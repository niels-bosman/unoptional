use tsrs_ast::Kind;

use super::candidates::{Candidate, Role};
use super::index::Index;
use super::judge::Known;
use super::ledger::Ledger;
use super::names::Name;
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

fn is_optional(source: N) -> bool {
	let mark = if is(source, Kind::Parameter) { source.question_token() } else { source.postfix_token() };
	mark.is_some_and(|mark| is(mark, Kind::QuestionToken))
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
		name: name_of(source.node),
		start: 0,
		role,
		proof,
		blanks: Vec::new(),
		advice: String::new(),
		rewrites: Vec::new(),
	};
	(candidate, declared)
}

impl Case<'_> {
	fn index_of(&self, sources: &[Definition], strict: &Set<Key>) -> Index {
		let (mut candidates, mut receivers) = (Vec::new(), Vec::new());
		for &source in sources {
			let proof = if strict.contains(&source.key) { Proof::OfValues } else { Proof::OfTypes };
			let (candidate, declared) = as_candidate(source, proof, self.crew.world.files);
			candidates.push(&*Box::leak(Box::new(candidate)));
			receivers.extend(declared);
		}
		self.index.of_others(&candidates, &receivers)
	}

	fn sources_of(&self, wave: &Set<Key>) -> Vec<Definition> {
		let feeds_wave = |key: &Key| self.ledger.fed_by_source[key].iter().any(|fed| wave.contains(fed));
		let sources = self.ledger.sources.values().copied();
		sources.filter(|source| !is_optional(source.node) && feeds_wave(&source.key)).collect()
	}

	pub fn doubt(&mut self) {
		let judged: Vec<&Candidate> =
			self.judge(Known::Everything).into_iter().map(|judgement| judgement.candidate).collect();
		let mut wave: Set<Key> = judged.iter().map(|candidate| candidate.key).collect();
		let defaults = judged.iter().filter(|candidate| candidate.proof == Proof::OfValues);
		let defaults: Vec<Key> = defaults.map(|candidate| candidate.key).collect();
		let mut asked: Set<(Key, bool)> = Set::default();
		let mut doubted = Set::default();
		loop {
			let strict = follow_all(defaults.iter().copied(), &reversed(&self.ledger.fed_by_source));
			let mut sources = self.sources_of(&wave);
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
			let declared = sources.iter().filter(|source| !is(source.node, Kind::Parameter));
			let files = self.reach.files_naming(declared.flat_map(|source| {
				let named = ancestors(source.node).filter(|around| !name_of(*around).is_empty());
				named.map(|around| (source.key.file, Name::Text(name_of(around))))
			}));
			for part in self.supplies_for(&self.index_of(&sources, &strict), &files) {
				found.absorb(part);
			}
			doubted.extend(found.omitted_candidates);
			self.ledger.absorb(Ledger {
				fed_by_source: found.fed_by_source,
				sources: found.sources,
				..Ledger::default()
			});
		}
		self.ledger.omitted_candidates.extend(follow_all(doubted, &self.ledger.fed_by_source));
	}
}
