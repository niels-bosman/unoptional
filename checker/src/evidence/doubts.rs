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
use crate::facts::{FileId, Key, Set, follow_all, relate};
use crate::lane::{About, Definition, Proof};
use crate::syntax::*;
use crate::workspace::Files;

pub fn record_sources(sources: &[Definition], fed: Key, ledger: &mut Ledger) {
	for &source in sources {
		relate(&mut ledger.fed_by_source, source.key, fed);
		ledger.sources.insert(source.key, source);
	}
}

fn is_followed(source: &Definition) -> bool {
	source.key.is_items()
		|| source.key.is_results()
		|| source.key.is_told()
		|| !is(source.node, Kind::Parameter)
		|| !is_optional(source.node)
}

pub fn spots_of(file: FileId, around: impl Iterator<Item = N>) -> impl Iterator<Item = (FileId, Name)> {
	around.flat_map(names_declared_by).map(move |name| (file, Name::Text(name)))
}

fn scene_of(files: &Files, node: N) -> Scene<'_> {
	let file = file_of(node);
	Scene { files, file, id: files.id(file) }
}

fn as_candidate(source: Definition, proof: Proof, files: &Files) -> (Candidate, Option<DeclaredReceiver>) {
	let place = place_among_parameters(source.node);
	let declared = place.map(|(function, _)| receiver_of(function, &scene_of(files, function)));
	let declared = declared.map(|declared| DeclaredReceiver { is_leaked: false, ..declared });
	let role = match (&declared, place) {
		(Some(declared), Some((_, index))) => {
			Role::Parameter { receiver: declared.receiver.key, index, earlier_optionals: Vec::new() }
		}
		_ => Role::Property { owners: Vec::new() },
	};
	let candidate = Candidate {
		key: source.key,
		declaration: source.key.of_node(),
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
	fn index_of(&self, sources: &[Definition], strict: &Set<Key>, proof: Proof, ledger: &mut Ledger) -> Index {
		let (mut candidates, mut receivers) = (Vec::new(), Vec::new());
		for &source in sources {
			let proof = match source.key {
				key if key.is_items() => proof.on(About::Items),
				key if key.is_name() => proof.on(About::Name),
				key if key.is_results() => proof.on(About::Results),
				key if key.is_told() => proof.on(About::Told),
				key if strict.contains(&key) => proof.on(About::Default),
				_ => proof,
			};
			let (candidate, declared) = as_candidate(source, proof, self.crew.world.files);
			candidates.push(&*Box::leak(Box::new(candidate)));
			receivers.extend(declared);
		}
		self.index.of_others(&candidates, &receivers, ledger)
	}

	fn sources_of(&self, wave: &Set<Key>, proof: Proof) -> Vec<Definition> {
		let feeds_wave = |key: &Key| self.ledger.fed_by_source[key].iter().any(|fed| wave.contains(fed));
		let sources = self.ledger.sources.values().copied();
		sources.filter(|source| (proof.against_null || is_followed(source)) && feeds_wave(&source.key)).collect()
	}

	pub(super) fn files_around(&self, sources: &[Definition]) -> Reached {
		let declared = sources.iter().filter(|source| !is(source.node, Kind::Parameter) || is_in_signature(source));
		self.reach.files_naming(declared.flat_map(|source| {
			let own = Some(source.node).filter(|&node| is(node, Kind::VariableDeclaration));
			spots_of(source.key.file, own.into_iter().chain(ancestors(source.node)))
		}))
	}

	fn sources_feeding(&self, defaults: &Set<Key>, proof: Proof) -> (Vec<Definition>, Set<Key>) {
		let strict = follow_all(defaults.iter().copied(), &reversed(&self.ledger.fed_by_source));
		let sources = self.ledger.sources.values().copied();
		let is_asked = |source: &Definition| proof.against_null || is_followed(source);
		(sources.filter(|source| is_asked(source) && strict.contains(&source.key)).collect(), strict)
	}

	fn settle(&self, defaults: &mut Set<Key>, doubted: impl IntoIterator<Item = Key>) -> Set<Key> {
		let settled = follow_all(doubted, &self.ledger.fed_by_source);
		defaults.retain(|key| !settled.contains(key));
		settled
	}

	fn doubted_by_tests(&self, mut defaults: Set<Key>, proof: Proof) -> Set<Key> {
		let asked = defaults.clone();
		let (sources, strict) = self.sources_feeding(&defaults, proof);
		if !sources.is_empty() {
			let index = Index { asks_tests: true, ..self.index_of(&sources, &strict, proof, &mut Ledger::default()) };
			let found = self.supplies_for(&index, &self.files_around(&sources));
			self.settle(&mut defaults, found.into_iter().flat_map(|part| part.omitted_by_tests.into_keys()));
		}
		let (sources, _) = self.sources_feeding(&defaults, proof);
		if !sources.is_empty() {
			self.settle(&mut defaults, self.filled_unchecked(&sources, &self.files_around(&sources), true));
		}
		asked.into_iter().filter(|key| !defaults.contains(key)).collect()
	}

	fn doubt_about(&mut self, judged: &[&Candidate], proof: Proof) {
		let own: Set<Key> = judged.iter().map(|candidate| candidate.key).collect();
		let mut wave = own.clone();
		let defaults = judged.iter().filter(|candidate| candidate.proof.about == About::Default);
		let defaults: Set<Key> = defaults.map(|candidate| candidate.key).collect();
		let mut asked: Set<(Key, bool)> = Set::default();
		let mut doubted: Set<Key> = Set::default();
		loop {
			let fed_by = reversed(&self.ledger.fed_by_source);
			let strict = follow_all(defaults.iter().copied(), &fed_by);
			let settled = follow_all(doubted.iter().copied(), &self.ledger.fed_by_source);
			let open = follow_all(own.difference(&settled).copied(), &fed_by);
			let mut sources = self.sources_of(&wave, proof);
			sources.retain(|source| {
				open.contains(&source.key) && asked.insert((source.key, strict.contains(&source.key)))
			});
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
			let index = self.index_of(&others, &strict, proof, &mut found);
			let mut parts = self.supplies_for(&index, &files);
			if !in_signatures.is_empty() {
				let index = self.index_of(&in_signatures, &strict, proof, &mut Ledger::default());
				parts.extend(self.handed_to(&index, &files));
			}
			for part in parts {
				found.absorb(part);
			}
			let is_unseen = |candidate: &&Candidate| match candidate.role {
				Role::Parameter { receiver, .. } => self.is_called_unseen(&index.receivers[&receiver], &found),
				_ => false,
			};
			doubted.extend(index.candidates.iter().filter(is_unseen).map(|candidate| candidate.key));
			doubted.extend(found.omitted_candidates);
			self.ledger.absorb(Ledger {
				fed_by_source: found.fed_by_source,
				fed_by_package: found.fed_by_package,
				sources: found.sources,
				offers: found.offers,
				..Ledger::default()
			});
		}
		let mut left = defaults;
		let settled = self.settle(&mut left, doubted);
		self.ledger.omitted_candidates.extend(settled.intersection(&own));
		let by_tests = self.doubted_by_tests(left, proof);
		self.ledger.omitted_candidates.extend(by_tests);
	}

	pub fn doubt(&mut self) {
		let judged = self.open_candidates(Known::Everything);
		let is_warning = |candidate: &&Candidate| self.ledger.omitted_by_tests.contains_key(&candidate.key);
		let (warnings, errors): (Vec<&Candidate>, Vec<_>) = judged.into_iter().partition(is_warning);
		for judged in [errors, warnings] {
			let (against_null, others): (Vec<_>, Vec<_>) =
				judged.iter().copied().partition(|candidate| candidate.proof.against_null);
			self.doubt_about(&others, Proof::OF_TYPES);
			self.doubt_about(&against_null, Proof::AGAINST_NULL);
			self.doubt_unchecked(&judged);
		}
	}
}
