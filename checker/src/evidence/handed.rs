use tsrs_ast::Kind;

use super::candidates::{Candidate, Role};
use super::doubts::record_sources;
use super::index::Index;
use super::ledger::Ledger;
use super::outside::record_origins;
use super::reach::{Parts, Reached};
use super::recalled::{facts_in, write_parts};
use super::stages::Case;
use super::survey::Survey;
use super::visits::{Inputs, Stage};
use crate::facts::{FileId, Key, Set, relate, related};
use crate::lane::{Definition, Front, Lane, MICROS_BEFORE_TYPES};
use crate::recall::Facts;
use crate::syntax::*;

const MICROS_PER_KB_LISTED: u64 = 14;
const MICROS_PER_KB_HANDED: u64 = 14;

pub fn is_in_signature(source: &Definition) -> bool {
	is(source.node, Kind::Parameter) && source.node.parent().is_some_and(|function| function.body().is_none())
}

pub fn record_what_it_gets(
	lane: &mut Lane,
	survey: &Survey,
	function: N,
	parameters: &[&Candidate],
	ledger: &mut Ledger,
) {
	for candidate in parameters {
		if let Role::Parameter { index, .. } = candidate.role {
			let front = lane.front_of(function, index);
			record_front(&front, candidate, (survey, function), ledger);
		}
	}
}

fn record_front(front: &Front, candidate: &Candidate, (survey, at): (&Survey, N), ledger: &mut Ledger) {
	if front.is_unchecked {
		ledger.omit(candidate, survey.is_test, survey.key(at));
	}
	record_sources(&front.before, candidate.key, ledger);
}

fn record_handed(lane: &mut Lane, survey: &Survey, index: &Index, parts: &Parts, ledger: &mut Ledger) {
	for &value in survey.flows.iter().filter(|&&value| parts.has(value, survey)) {
		let filled = lane.parameter_filled_by(value);
		for candidate in index.candidates.among(filled.as_slice()) {
			if lane.is_possibly_absent(value, candidate.proof) {
				ledger.omit(candidate, survey.is_test, survey.key(value));
			} else {
				record_origins(&lane.origins_of(value, candidate.proof), candidate.key, ledger);
			}
		}
		for (own, front) in lane.fronts_of(value, |parameter| index.candidates.has(parameter.key)) {
			for candidate in index.candidates.among(&[own]) {
				record_front(&front, candidate, (survey, value), ledger);
			}
		}
	}
}

fn record_holders(lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
	for &value in &survey.flows {
		let filled = lane.parameter_filled_by(value);
		let taken = lane.parameters_taken_by(value);
		for parameter in filled.into_iter().chain(taken.into_iter().map(|(_, parameter)| parameter)) {
			relate(&mut ledger.holders_by_parameter, parameter.key, Key::file(survey.id));
		}
	}
}

impl Case<'_> {
	fn list_holders(&mut self, files: &Reached) {
		let listed = &self.listed;
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_LISTED),
			|_, survey| !survey.is_test && files.has(survey.id) && !listed.contains(&survey.id),
			Inputs {
				stage: Stage::Holders,
				facts: &|_| Facts::default(),
				write: &|_, _, _| {},
				still_holds: &|_| true,
			},
			|lane, _, survey, ledger| record_holders(lane, survey, ledger),
		);
		self.absorb(found);
		let surveys = self.surveys.iter().flatten().map(|survey| survey.id);
		self.listed.extend(surveys.filter(|&file| files.has(file)));
	}

	pub(super) fn handed_to(&mut self, index: &Index, files: &Reached) -> Vec<Ledger> {
		self.list_holders(files);
		let holders =
			index.candidates.iter().flat_map(|own| related(&self.ledger.holders_by_parameter, &own.declaration));
		let holders: Set<FileId> = holders.map(|holder| holder.file).collect();
		self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_HANDED),
			|_, survey| !survey.is_test && files.has(survey.id) && holders.contains(&survey.id),
			Inputs {
				stage: Stage::Handed,
				facts: &|marks| facts_in(index, marks),
				write: &|to, _, survey| write_parts(to, files.parts_of(survey)),
				still_holds: &|_| true,
			},
			|lane, _, survey, ledger| record_handed(lane, survey, index, &files.parts_of(survey), ledger),
		)
	}
}
