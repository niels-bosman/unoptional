use tsrs_ast::Kind;

use super::calls::Callers;
use super::candidates::{Candidate, Role};
use super::index::Index;
use super::judge::Known;
use super::ledger::{Ledger, types_doubted};
use super::reach::Reached;
use super::recalled::{facts_about, facts_in};
use super::receivers::Receiver;
use super::stages::{Case, reversed};
use super::unchecked::{MICROS_PER_KB_TRUSTED, Unchecked};
use super::visits::{Inputs, Stage};
use crate::facts::{Key, Set, follow_all, merge, related};
use crate::lane::{Definition, MICROS_BEFORE_TYPES};
use crate::syntax::*;

fn owners_of(source: &Definition) -> impl Iterator<Item = Key> {
	let file = source.key.file;
	let around = ancestors(source.node).take_while(|&node| !is_function(node));
	let objects = around.filter(|&node| is(node, Kind::ObjectLiteralExpression));
	type_owners(source.node).chain(objects).map(move |owner| key_in(file, owner))
}

fn is_among(doubted: &Set<Key>, source: &Definition) -> bool {
	doubted.contains(&source.key.of_node()) || owners_of(source).any(|owner| doubted.contains(&owner))
}

impl Case<'_> {
	pub(super) fn is_called_unseen(&self, receiver: &Receiver, found: &Ledger) -> bool {
		let key = &receiver.key;
		let is_global = !self.crew.world.files.is_module(key.file);
		let is_offered = is_global
			|| [&self.ledger, found]
				.iter()
				.any(|ledger| ledger.exported_receivers.contains(key) || ledger.handed_out_receivers.contains(key));
		let named = if is_global { &self.ledger.names_used_outside } else { &self.ledger.names_used_untyped };
		let is_named = |name| named.contains(name);
		let is_named = is_named(receiver.name) && (receiver.owner.is_empty() || is_named(receiver.owner));
		let is_known = receiver.is_member
			|| receiver.name.is_empty()
			|| self.ledger.imported_files.contains(&Key::file(key.file))
			|| found.uses_by_receiver.contains_key(key)
			|| found.passed_around_receivers.contains(key);
		found.leaked_receivers.contains(key) || (is_offered && (is_named || !is_known))
	}

	pub(super) fn filled_unchecked(&self, sources: &[Definition], reached: &Reached, in_tests: bool) -> Vec<Key> {
		let types = follow_all(sources.iter().flat_map(owners_of), &reversed(&self.ledger.mentions_by_type));
		let arriving = types.iter().filter(|_| !in_tests);
		let arriving = arriving.flat_map(|key| related(&self.ledger.receivers_by_arriving_type, key));
		let index = Index { holds_sources: true, ..self.index.narrow(&[], &arriving.copied().collect()) };
		let callers = Callers::of(&index, self.crew);
		let unchecked = Unchecked {
			types: &types,
			reached,
			generics: &self.index.generics,
			files: self.crew.world.files,
			in_tests,
		};
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_TRUSTED),
			|member, survey| callers.may_be_in(member, survey) || unchecked.may_fill(survey),
			Inputs {
				stage: Stage::Faked,
				facts: &|marks| {
					let mut facts = facts_in(&index, marks);
					facts.extend(facts_about(&types, marks));
					facts
				},
				write: &|to, member, survey| {
					callers.write_names(to, member, survey);
					unchecked.write(to, survey);
				},
				still_holds: &|_| true,
			},
			|lane, member, survey, ledger| {
				callers.record(lane, member, survey, ledger);
				unchecked.record(lane, survey, ledger);
			},
		);
		let mut known = Ledger::joining(found);
		merge(&mut known.types_poured, self.ledger.types_poured.clone());
		self.follow_poured(&sources.iter().flat_map(owners_of).collect(), &types, &mut known, in_tests);
		known.distrusted_types.extend(&self.ledger.distrusted_types);
		let is_unseen = |key: &Key| self.is_called_unseen(&index.receivers[key], &known);
		let unseen: Set<Key> = index.receivers.keys().copied().filter(is_unseen).collect();
		let arriving = self.ledger.receivers_by_arriving_type.iter();
		let arriving = arriving.filter(|(_, receivers)| receivers.iter().any(|key| unseen.contains(key)));
		known.distrusted_types.extend(arriving.map(|(key, _)| key));
		let faked = types_doubted(&known.distrusted_types, &self.ledger.mentions_by_type, &known.types_poured);
		sources.iter().filter(|source| is_among(&faked, source)).map(|source| source.key).collect()
	}

	pub(super) fn doubt_unchecked(&mut self, judged: &[&Candidate]) {
		let fed_by = reversed(&self.ledger.fed_by_source);
		let is_open = |candidate: &&&Candidate| !self.ledger.omitted_candidates.contains(&candidate.key);
		let judged: Vec<&Candidate> = judged.iter().filter(is_open).copied().collect();
		let against_null = judged.iter().filter(|candidate| candidate.proof.against_null);
		let feeds_null = follow_all(against_null.map(|candidate| candidate.key), &fed_by);
		let own: Set<Key> = judged.iter().map(|candidate| candidate.key).collect();
		let feeds_any = follow_all(own.iter().copied(), &fed_by);
		let is_field = |source: &Definition| {
			let feeding = if is_optional(source.node) { &feeds_null } else { &feeds_any };
			!is(source.node, Kind::Parameter) && !source.key.is_results() && feeding.contains(&source.key)
		};
		let fields = self.ledger.sources.values().copied().filter(is_field);
		let distrusted =
			types_doubted(&self.ledger.distrusted_types, &self.ledger.mentions_by_type, &self.ledger.types_poured);
		let (doubted, others): (Vec<Definition>, Vec<_>) = fields.partition(|source| is_among(&distrusted, source));
		let mut filled: Vec<Key> = doubted.iter().map(|source| source.key).collect();
		if !others.is_empty() {
			filled.extend(self.filled_unchecked(&others, &self.files_around(&others), false));
		}
		let doubted = follow_all(filled, &self.ledger.fed_by_source);
		self.ledger.omitted_candidates.extend(doubted.intersection(&own));
	}

	pub fn trust(&mut self) {
		let candidates = self.open_candidates(Known::Supplies);
		let properties: Vec<&Candidate> = candidates.into_iter().filter(|candidate| candidate.is_property()).collect();
		let owners = properties.iter().flat_map(|candidate| match &candidate.role {
			Role::Property { owners } => owners.clone(),
			_ => Vec::new(),
		});
		let owners: Set<Key> = owners.collect();
		let types = follow_all(owners.iter().copied(), &reversed(&self.ledger.mentions_by_type));
		let receivers =
			types.iter().flat_map(|key| related(&self.ledger.receivers_by_arriving_type, key)).copied().collect();
		let index = self.index.narrow(&[], &receivers);
		let callers = Callers::of(&index, self.crew);
		let reached = self.files_reached_by(properties.iter().copied());
		let (files, workspace) = (self.crew.world.files, &self.crew.world.workspace);
		let unchecked =
			Unchecked { types: &types, reached: &reached, generics: &self.index.generics, files, in_tests: false };
		let named_outside = &self.ledger.names_used_outside;
		let is_offered = |name: &str| name != "default" && named_outside.contains(name);
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_TRUSTED),
			|member, survey| callers.may_be_in(member, survey) || unchecked.may_fill(survey),
			Inputs {
				stage: Stage::Trust,
				facts: &|marks| {
					let mut facts = facts_in(&index, marks);
					facts.extend(facts_about(&types, marks));
					facts
				},
				write: &|to, member, survey| {
					callers.write_names(to, member, survey);
					unchecked.write(to, survey);
					to.number(u64::from(workspace.is_published(files.name(survey.id))));
				},
				still_holds: &|ledger| {
					ledger.names_offered.iter().all(|name| is_offered(name))
						&& !ledger.names_withheld.iter().any(|name| is_offered(name))
				},
			},
			|lane, member, survey, ledger| {
				callers.record(lane, member, survey, ledger);
				unchecked.record(lane, survey, ledger);
				if unchecked.may_fill(survey) {
					let is_published = workspace.is_published(files.name(survey.id));
					let taken = lane.types_taken_from_outside(survey.file, |name| {
						if is_published {
							return true;
						}
						let names =
							if is_offered(name) { &mut ledger.names_offered } else { &mut ledger.names_withheld };
						names.insert(name);
						is_offered(name)
					});
					ledger.distrusted_types.extend(taken);
				}
			},
		);
		let mut known = Ledger::joining(found);
		self.follow_poured(&owners, &types, &mut known, false);
		self.ledger.absorb(known);
	}
}
