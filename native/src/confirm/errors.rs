use std::ops::Range;
use std::thread::scope;

use rustc_hash::FxHashMap;
use tsrs_ast::{Diagnostic, SourceFile};
use tsrs_checker::Checker;
use tsrs_compiler::{Context, Program};
use tsrs_core::P;

use super::Confirm;
use super::baseline::Order;
use super::edited::Edited;
use super::problems::{Problem, problem_of};
use crate::evidence::{Candidate, Edit};
use crate::facts::FileId;
use crate::lane::Lane;
use crate::threads::on_large_stack;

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
		self.baselines[member].learn(Order::AfterOthers(file), || {
			let find = |lane: &mut Lane| errors_in(self.program(member), lane.checker(), source);
			vec![(file, self.crew.with_lane(member, file, find))]
		});
	}

	pub(super) fn problems_in(&self, errors: Errors) -> Vec<Problem> {
		let errors = errors.into_iter().flat_map(|(_, own)| own);
		errors.map(|error| problem_of(error, |name| self.crew.world.files.named(name))).collect()
	}

	fn check_afresh(&self, member: usize, edited: &'static Edited, files: &[FileId]) -> Errors {
		let mut checker = tsrs_checker::new_checker(edited);
		let sources = files.iter().filter_map(|&file| Some((file, self.file_in(member, file)?)));
		let errors =
			sources.map(|(file, source)| (file, errors_in(self.program(member), &mut checker, edited.latest(source))));
		let errors = errors.filter(|(_, own)| !own.is_empty()).collect();
		std::mem::forget(checker);
		errors
	}

	pub(super) fn problems_with(
		&self,
		member: usize,
		required: &[&'static Candidate],
		files: &[FileId],
	) -> Vec<Problem> {
		if required.is_empty() || files.is_empty() {
			return Vec::new();
		}
		let edited = self.edited(member, required);
		let errors = scope(|scope| {
			on_large_stack(scope, || {
				let order = Order::Afresh(files.to_vec());
				self.baselines[member].learn(order, || self.check_afresh(member, self.edited(member, &[]), files));
			});
			self.check_afresh(member, edited, files)
		});
		for (file, _) in &errors {
			self.learn_errors_before(member, *file);
		}
		self.problems_in(self.baselines[member].only_new(errors))
	}
}
