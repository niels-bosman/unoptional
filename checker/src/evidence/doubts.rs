use tsrs_ast::Kind;

use super::candidates::{Candidate, Role};
use super::index::Index;
use super::judge::Known;
use super::ledger::Ledger;
use super::names::Name;
use super::reach::Reached;
use super::recalled::{facts_about, write_parts};
use super::receivers::{DeclaredReceiver, receiver_of};
use super::scene::Scene;
use super::stages::{Case, reversed};
use super::trust::record_unchecked_flows;
use super::visits::{Inputs, Stage};
use crate::facts::{Key, Set, follow_all, relate};
use crate::lane::{Definition, MICROS_BEFORE_TYPES, Proof};
use crate::syntax::*;
use crate::workspace::Files;

const MICROS_PER_KB_FAKED: u64 = 14;

pub fn record_sources(sources: &[Definition], fed: Key, ledger: &mut Ledger) {
	for &source in sources {
		relate(&mut ledger.fed_by_source, source.key, fed);
		ledger.sources.insert(source.key, source);
	}
}

fn scene_of(files: &Files, node: N) -> Scene<'_> {
	let file = file_of(node);
	Scene { files, file, id: files.id(file) }
}

fn as_candidate(source: Definition, proof: Proof, files: &Files) -> (Candidate, Option<DeclaredReceiver>) {
	let function = source.node.parent().filter(|_| is(source.node, Kind::Parameter));
	let declared = function.map(|function| receiver_of(function, &scene_of(files, function)));
	let index = function.and_then(|function| function.parameters().iter().position(|&one| one == source.node));
	let role = match (&declared, index) {
		(Some(declared), Some(index)) => {
			Role::Parameter { receiver: declared.receiver.key, index, earlier_optionals: Vec::new() }
		}
		_ => Role::Property { owners: Vec::new() },
	};
	let candidate = Candidate {
		key: source.key,
		declaration: source.key,
		name: name_of(source.node),
		owner: "",
		start: 0,
		role,
		proof,
		blanks: Vec::new(),
		advice: String::new(),
		never_passed: "",
		rewrites: Vec::new(),
	};
	(candidate, declared)
}

impl Case<'_> {
	fn index_of(&self, sources: &[Definition], strict: &Set<Key>, proof: Proof) -> Index {
		let (mut candidates, mut receivers) = (Vec::new(), Vec::new());
		for &source in sources {
			let proof = if strict.contains(&source.key) { Proof::OfValues } else { proof };
			let (candidate, declared) = as_candidate(source, proof, self.crew.world.files);
			candidates.push(&*Box::leak(Box::new(candidate)));
			receivers.extend(declared);
		}
		self.index.of_others(&candidates, &receivers)
	}

	fn sources_of(&self, wave: &Set<Key>, proof: Proof) -> Vec<Definition> {
		let feeds_wave = |key: &Key| self.ledger.fed_by_source[key].iter().any(|fed| wave.contains(fed));
		let sources = self.ledger.sources.values().copied();
		sources
			.filter(|source| (proof == Proof::AgainstNull || !is_optional(source.node)) && feeds_wave(&source.key))
			.collect()
	}

	fn faked_by_tests(&self, sources: &[Definition], reached: &Reached) -> Vec<Key> {
		let owners_of = |source: &Definition| {
			let file = source.key.file;
			type_owners(source.node).map(move |owner| key_in(file, owner))
		};
		let types = follow_all(sources.iter().flat_map(owners_of), &reversed(&self.ledger.mentions_by_type));
		let files = self.crew.world.files;
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_FAKED),
			|_, survey| survey.is_test && reached.has(survey.id),
			Inputs {
				stage: Stage::Faked,
				facts: &|marks| facts_about(&types, marks),
				write: &|to, _, survey| write_parts(to, reached.parts_of(survey)),
				still_holds: &|_| true,
			},
			|lane, _, survey, ledger| {
				record_unchecked_flows(lane, survey, files, &types, &reached.parts_of(survey), ledger);
			},
		);
		let faked = found.into_iter().flat_map(|ledger| ledger.distrusted_types);
		let faked = follow_all(faked, &self.ledger.mentions_by_type);
		let is_faked = |source: &&Definition| owners_of(source).any(|owner| faked.contains(&owner));
		sources.iter().filter(is_faked).map(|source| source.key).collect()
	}

	fn files_around(&self, sources: &[Definition]) -> Reached {
		let declared = sources.iter().filter(|source| !is(source.node, Kind::Parameter));
		let spots = declared.flat_map(|source| {
			let named = ancestors(source.node).filter(|around| !name_of(*around).is_empty());
			named.map(|around| (source.key.file, Name::Text(name_of(around))))
		});
		self.reach.files_naming(spots)
	}

	fn sources_feeding(&self, defaults: &Set<Key>) -> (Vec<Definition>, Set<Key>) {
		let strict = follow_all(defaults.iter().copied(), &reversed(&self.ledger.fed_by_source));
		let sources = self.ledger.sources.values().copied();
		(sources.filter(|source| !is_optional(source.node) && strict.contains(&source.key)).collect(), strict)
	}

	fn settle(&self, defaults: &mut Set<Key>, doubted: impl IntoIterator<Item = Key>) -> Set<Key> {
		let settled = follow_all(doubted, &self.ledger.fed_by_source);
		defaults.retain(|key| !settled.contains(key));
		settled
	}

	fn doubted_by_tests(&self, mut defaults: Set<Key>) -> Set<Key> {
		let asked = defaults.clone();
		let (sources, strict) = self.sources_feeding(&defaults);
		if !sources.is_empty() {
			let index = Index { asks_tests: true, ..self.index_of(&sources, &strict, Proof::OfValues) };
			let found = self.supplies_for(&index, &self.files_around(&sources));
			self.settle(&mut defaults, found.into_iter().flat_map(|part| part.omitted_by_tests.into_keys()));
		}
		let (sources, _) = self.sources_feeding(&defaults);
		if !sources.is_empty() {
			self.settle(&mut defaults, self.faked_by_tests(&sources, &self.files_around(&sources)));
		}
		asked.into_iter().filter(|key| !defaults.contains(key)).collect()
	}

	fn doubt_about(&mut self, judged: &[&Candidate], proof: Proof) {
		let own: Set<Key> = judged.iter().map(|candidate| candidate.key).collect();
		let mut wave = own.clone();
		let defaults = judged.iter().filter(|candidate| candidate.proof == Proof::OfValues);
		let defaults: Set<Key> = defaults.map(|candidate| candidate.key).collect();
		let mut asked: Set<(Key, bool)> = Set::default();
		let mut doubted = Set::default();
		loop {
			let strict = follow_all(defaults.iter().copied(), &reversed(&self.ledger.fed_by_source));
			let mut sources = self.sources_of(&wave, proof);
			sources.retain(|source| asked.insert((source.key, strict.contains(&source.key))));
			if sources.is_empty() {
				break;
			}
			let is_unset = |source: &&Definition| {
				strict.contains(&source.key) && self.ledger.unset_names.contains(name_of(source.node))
			};
			doubted.extend(sources.iter().filter(is_unset).map(|source| source.key));
			wave = sources.iter().map(|source| source.key).collect();
			let mut found = Ledger::default();
			let files = self.files_around(&sources);
			for part in self.supplies_for(&self.index_of(&sources, &strict, proof), &files) {
				found.absorb(part);
			}
			doubted.extend(found.omitted_candidates);
			self.ledger.absorb(Ledger {
				fed_by_source: found.fed_by_source,
				sources: found.sources,
				offers: found.offers,
				..Ledger::default()
			});
		}
		let mut left = defaults;
		let settled = self.settle(&mut left, doubted);
		self.ledger.omitted_candidates.extend(settled.intersection(&own));
		let by_tests = self.doubted_by_tests(left);
		self.ledger.omitted_candidates.extend(by_tests);
	}

	pub fn doubt(&mut self) {
		let judged = self.open_candidates(Known::Everything);
		let is_warning = |candidate: &&Candidate| self.ledger.omitted_by_tests.contains_key(&candidate.key);
		let (warnings, errors): (Vec<&Candidate>, Vec<_>) = judged.into_iter().partition(is_warning);
		for judged in [errors, warnings] {
			let (against_null, others): (Vec<_>, Vec<_>) =
				judged.into_iter().partition(|candidate| candidate.proof == Proof::AgainstNull);
			self.doubt_about(&others, Proof::OfTypes);
			self.doubt_about(&against_null, Proof::AgainstNull);
		}
	}
}
