use std::ops::Range;

use rustc_hash::FxHashMap;
use tsrs_ast::{Diagnostic, SourceFile};
use tsrs_checker::Checker;
use tsrs_compiler::{Context, Program};
use tsrs_core::P;

use super::Confirm;
use super::baseline::Piece;
use super::edited::Edited;
use super::problems::{Problem, identity_of, problem_of};
use crate::evidence::{Candidate, Edit};
use crate::facts::{FileId, Set};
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

	fn learn_errors_near(&self, member: usize, file: FileId, errors: &[P<Diagnostic>]) {
		let Some(source) = self.file_in(member, file) else { return };
		let positions = errors.iter().map(|&error| identity_of(error).0);
		let statements: Set<usize> = self.verdict.statements_at(file, positions);
		self.crew.with_lane(member, file, |lane| {
			for at in statements {
				let find = || errors_in_statements(lane.checker(), source, std::slice::from_ref(&(at..at + 1)));
				self.baselines[member].learn(file, Piece::Statement(at), find);
			}
		});
	}

	pub(super) fn only_new(&self, member: usize, file: FileId, errors: Vec<P<Diagnostic>>) -> Vec<P<Diagnostic>> {
		let Some(source) = self.file_in(member, file).filter(|_| !errors.is_empty()) else { return errors };
		let before = &self.baselines[member];
		if self.can_be_split(member, source) {
			self.learn_errors_near(member, file, &errors);
		}
		let unexplained = before.only_new(file, errors);
		if unexplained.is_empty() {
			return unexplained;
		}
		let find = |lane: &mut Lane| errors_in(self.program(member), lane.checker(), source);
		before.learn(file, Piece::Whole, || self.crew.with_lane(member, file, find));
		before.only_new(file, unexplained)
	}

	fn errors_alone(&self, member: usize, edited: &'static Edited, file: FileId) -> Vec<P<Diagnostic>> {
		let Some(source) = self.file_in(member, file) else { return Vec::new() };
		let find = |lane: &mut Lane| errors_in(self.program(member), lane.checker(), edited.latest(source));
		Lane::new(edited, self.crew.world.files).run(find)
	}

	pub(super) fn problems_alone(&self, member: usize, tries: &[(&'static Edited, FileId)]) -> Vec<Vec<Problem>> {
		let before = &self.baselines_alone[member];
		let unedited = self.edited(member, &[]);
		let files: Set<FileId> = tries.iter().map(|(_, file)| *file).collect();
		let baselines = files.into_iter().map(|file| (None, file));
		let work: Vec<_> = tries.iter().map(|&(edited, file)| (Some(edited), file)).chain(baselines).collect();
		let found = parallel(&work, self.crew.checkers_that_fit(), |&(edited, file)| match edited {
			Some(edited) => self.errors_alone(member, edited, file),
			None => {
				before.learn(file, Piece::Whole, || self.errors_alone(member, unedited, file));
				Vec::new()
			}
		});
		let named = |name: &str| self.crew.world.files.named(name);
		let only_new = |(&(_, file), errors)| before.only_new(file, errors);
		let new = tries.iter().zip(found).map(only_new);
		new.map(|errors| errors.into_iter().map(|error| problem_of(error, named)).collect()).collect()
	}
}
