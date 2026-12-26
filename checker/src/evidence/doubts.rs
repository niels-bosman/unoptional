use tsrs_ast::Kind;

use super::candidates::{Candidate, Role};
use super::handed::is_in_signature;
use super::index::Index;
use super::judge::Known;
use super::ledger::Ledger;
use super::names::Name;
use super::reach::Reached;
use super::receivers::{DeclaredReceiver, receiver_of};
use super::scene::Scene;
use super::stages::{Case, reversed};
use crate::facts::{Key, Set, follow_all, relate};
use crate::lane::{Definition, Proof};
use crate::syntax::*;
use crate::workspace::Files;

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
	let place = place_among_parameters(source.node);
	let declared = place.map(|(function, _)| receiver_of(function, &scene_of(files, function)));
	let role = match (&declared, place) {
		(Some(declared), Some((_, index))) => {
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

	pub(super) fn files_around(&self, sources: &[Definition]) -> Reached {
		let declared = sources.iter().filter(|source| !is(source.node, Kind::Parameter) || is_in_signature(source));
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
			self.settle(&mut defaults, self.filled_unchecked(&sources, &self.files_around(&sources), true));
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
			let (in_signatures, others): (Vec<_>, Vec<_>) = sources.into_iter().partition(is_in_signature);
			let mut parts = self.supplies_for(&self.index_of(&others, &strict, proof), &files);
			if !in_signatures.is_empty() {
				parts.extend(self.handed_to(&self.index_of(&in_signatures, &strict, proof), &files));
			}
			for part in parts {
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
				judged.iter().copied().partition(|candidate| candidate.proof == Proof::AgainstNull);
			self.doubt_about(&others, Proof::OfTypes);
			self.doubt_about(&against_null, Proof::AgainstNull);
			self.doubt_unchecked(&judged);
		}
	}
}
