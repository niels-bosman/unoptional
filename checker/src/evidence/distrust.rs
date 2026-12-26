use tsrs_ast::Kind;

use super::calls::Callers;
use super::candidates::{Candidate, Role};
use super::judge::Known;
use super::ledger::types_doubted;
use super::reach::Reached;
use super::recalled::{facts_about, facts_in, write_parts};
use super::stages::{Case, reversed};
use super::survey::Survey;
use super::trust::record_unchecked_flows;
use super::visits::{Inputs, Stage};
use crate::facts::{Key, Set, follow_all, merge, related};
use crate::lane::{Definition, MICROS_BEFORE_TYPES, Proof};
use crate::syntax::*;

const MICROS_PER_KB_TRUSTED: u64 = 14;

fn owners_of(source: &Definition) -> impl Iterator<Item = Key> {
	let file = source.key.file;
	type_owners(source.node).map(move |owner| key_in(file, owner))
}

impl Case<'_> {
	pub(super) fn filled_unchecked(&self, sources: &[Definition], reached: &Reached, in_tests: bool) -> Vec<Key> {
		let types = follow_all(sources.iter().flat_map(owners_of), &reversed(&self.ledger.mentions_by_type));
		let files = self.crew.world.files;
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_TRUSTED),
			|_, survey| survey.is_test == in_tests && reached.has(survey.id),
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
		let mut poured = self.ledger.types_poured.clone();
		let mut faked = self.ledger.distrusted_types.clone();
		for ledger in found {
			merge(&mut poured, ledger.types_poured);
			faked.extend(ledger.distrusted_types);
		}
		let faked = types_doubted(&faked, &self.ledger.mentions_by_type, &poured);
		let is_faked = |source: &&Definition| owners_of(source).any(|owner| faked.contains(&owner));
		sources.iter().filter(is_faked).map(|source| source.key).collect()
	}

	pub(super) fn doubt_unchecked(&mut self, judged: &[&Candidate]) {
		let fed_by = reversed(&self.ledger.fed_by_source);
		let against_null = judged.iter().filter(|candidate| candidate.proof == Proof::AgainstNull);
		let feeds_null = follow_all(against_null.map(|candidate| candidate.key), &fed_by);
		let own: Set<Key> = judged.iter().map(|candidate| candidate.key).collect();
		let feeds_any = follow_all(own.iter().copied(), &fed_by);
		let is_field = |source: &Definition| {
			let feeding = if is_optional(source.node) { &feeds_null } else { &feeds_any };
			!is(source.node, Kind::Parameter) && feeding.contains(&source.key)
		};
		let fields = self.ledger.sources.values().copied().filter(is_field);
		let distrusted =
			types_doubted(&self.ledger.distrusted_types, &self.ledger.mentions_by_type, &self.ledger.types_poured);
		let is_distrusted = |source: &Definition| owners_of(source).any(|owner| distrusted.contains(&owner));
		let (doubted, others): (Vec<Definition>, Vec<_>) = fields.partition(is_distrusted);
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
		let types = follow_all(owners, &reversed(&self.ledger.mentions_by_type));
		let receivers =
			types.iter().flat_map(|key| related(&self.ledger.receivers_by_arriving_type, key)).copied().collect();
		let index = self.index.narrow(&[], &receivers);
		let callers = Callers::of(&index, self.crew);
		let reached = self.files_reached_by(properties.iter().copied());
		let (files, workspace) = (self.crew.world.files, &self.crew.world.workspace);
		let named_outside = &self.ledger.names_used_outside;
		let may_fill = |survey: &Survey| !survey.is_test && reached.has(survey.id);
		let is_offered = |name: &str| name != "default" && named_outside.contains(name);
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_TRUSTED),
			|member, survey| callers.may_be_in(member, survey) || may_fill(survey),
			Inputs {
				stage: Stage::Trust,
				facts: &|marks| {
					let mut facts = facts_in(&index, marks);
					facts.extend(facts_about(&types, marks));
					facts
				},
				write: &|to, member, survey| {
					callers.write_names(to, member, survey);
					to.number(u64::from(may_fill(survey)));
					if may_fill(survey) {
						write_parts(to, reached.parts_of(survey));
						to.number(u64::from(workspace.is_published(files.name(survey.id))));
					}
				},
				still_holds: &|ledger| {
					ledger.names_offered.iter().all(|name| is_offered(name))
						&& !ledger.names_withheld.iter().any(|name| is_offered(name))
				},
			},
			|lane, member, survey, ledger| {
				callers.record(lane, member, survey, ledger);
				if may_fill(survey) {
					record_unchecked_flows(lane, survey, files, &types, &reached.parts_of(survey), ledger);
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
		self.absorb(found);
	}
}
