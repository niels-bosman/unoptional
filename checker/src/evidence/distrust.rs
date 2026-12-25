use super::calls::Callers;
use super::candidates::{Candidate, Role};
use super::judge::Known;
use super::recalled::{facts_about, facts_in, write_parts};
use super::stages::{Case, reversed};
use super::survey::Survey;
use super::trust::record_unchecked_flows;
use super::visits::{Inputs, Stage};
use crate::facts::{follow_all, related};
use crate::lane::MICROS_BEFORE_TYPES;

const MICROS_PER_KB_TRUSTED: u64 = 14;

impl Case<'_> {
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
