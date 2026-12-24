use std::ops::Range;

use rustc_hash::FxHashMap;
use tsrs_ast::{Diagnostic, SourceFile};
use tsrs_checker::Checker;
use tsrs_compiler::{Context, Program};
use tsrs_core::P;

use super::Confirm;
use super::edited::Edited;
use super::problems::{Problem, problem_of};
use crate::evidence::{Candidate, Edit};
use crate::facts::FileId;
use crate::lane::Lane;
use crate::threads::parallel;

pub type Errors = Vec<(FileId, Vec<P<Diagnostic>>)>;

pub(super) fn errors_in(program: &'static Program, checker: &mut Checker, file: P<SourceFile>) -> Vec<P<Diagnostic>> {
	program.get_semantic_diagnostics_with_checker(&Context::default(), checker, file)
}

pub(super) fn errors_in_statements(
	checker: &mut Checker,
	file: P<SourceFile>,
	statements: &[Range<usize>],
) -> Vec<P<Diagnostic>> {
	let check = |range: &Range<usize>| {
		let (errors, _) = checker.check_source_file_piece(&Context::default(), file, range.clone());
		errors.into_iter().filter(|error| !error.skipped_on_no_emit()).collect::<Vec<_>>()
	};
	statements.iter().flat_map(check).collect()
}

fn edits_by_file(candidates: &[&'static Candidate]) -> FxHashMap<FileId, Vec<Edit>> {
	let mut edits: FxHashMap<FileId, Vec<Edit>> = FxHashMap::default();
	for candidate in candidates {
		edits.entry(candidate.key.file).or_default().extend(&candidate.blanks);
	}
	edits
}

impl Confirm {
	pub(super) fn program(&self, member: usize) -> &'static Program {
		self.crew.members[member].project.program
	}

	pub(super) fn file_in(&self, member: usize, file: FileId) -> Option<P<SourceFile>> {
		self.program(member).get_source_file(self.crew.world.files.name(file))
	}

	pub(super) fn edited(&self, member: usize, candidates: &[&'static Candidate]) -> &'static Edited {
		let edits = edits_by_file(candidates);
		let copies = edits.iter().filter_map(|(&file, edits)| {
			let file = self.file_in(member, file)?;
			Some((file.get().path().clone(), self.drafts.copy_of(file, edits)))
		});
		Edited::new(self.program(member), &copies.collect())
	}

	pub(super) fn learn_errors_before(&self, member: usize, file: FileId) {
		let Some(source) = self.file_in(member, file) else { return };
		let find = |lane: &mut Lane| errors_in(self.program(member), lane.checker(), source);
		self.baselines[member].learn(file, || self.crew.with_lane(member, file, find));
	}

	fn errors_alone(&self, member: usize, edited: &'static Edited, file: FileId) -> Vec<P<Diagnostic>> {
		let Some(source) = self.file_in(member, file) else { return Vec::new() };
		let find = |lane: &mut Lane| errors_in(self.program(member), lane.checker(), edited.latest(source));
		Lane::new(edited, self.crew.world.files).run(find)
	}

	pub(super) fn problems_alone(&self, member: usize, tries: &[(&'static Edited, FileId)]) -> Vec<Vec<Problem>> {
		let before = &self.baselines_alone[member];
		parallel(tries, self.crew.checkers_that_fit(), |&(edited, file)| {
			let errors = self.errors_alone(member, edited, file);
			if !errors.is_empty() {
				before.learn(file, || self.errors_alone(member, self.edited(member, &[]), file));
			}
			let errors = before.only_new(vec![(file, errors)]).into_iter().flat_map(|(_, own)| own);
			errors.map(|error| problem_of(error, |name| self.crew.world.files.named(name))).collect()
		})
	}
}
