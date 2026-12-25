use std::ops::Range;

use tsrs_ast::SourceFile;
use tsrs_checker::Checker;
use tsrs_compiler::{Context, Program};
use tsrs_core::P;

use super::Confirm;
use super::baseline::Piece;
use super::problems::{Problem, problem_of};
use crate::facts::{FileId, Set};
use crate::lane::Lane;

pub type Errors = Vec<(FileId, Vec<Problem>)>;

impl Confirm {
	pub(super) fn program(&self, member: usize) -> &'static Program {
		self.crew.members[member].project.program
	}

	pub(super) fn file_in(&self, member: usize, file: FileId) -> Option<P<SourceFile>> {
		self.program(member).get_source_file(self.crew.world.files.name(file))
	}

	pub(super) fn errors_in(
		&self,
		member: usize,
		checker: &mut Checker,
		file: P<SourceFile>,
		statements: Option<&[Range<usize>]>,
	) -> Vec<Problem> {
		let context = Context::default();
		let errors = match statements {
			None => self.program(member).get_semantic_diagnostics_with_checker(&context, checker, file),
			Some(statements) => {
				let check = |range: &Range<usize>| checker.check_source_file_piece(&context, file, range.clone()).0;
				let errors = statements.iter().flat_map(check);
				errors.filter(|error| !error.skipped_on_no_emit()).collect()
			}
		};
		let named = |name: &str| self.crew.world.files.named(name);
		errors.into_iter().map(|error| problem_of(error, named)).collect()
	}

	fn learn_errors_near(&self, member: usize, file: FileId, errors: &[Problem]) {
		let Some(source) = self.file_in(member, file) else { return };
		let positions = errors.iter().map(|error| error.spot.position);
		let statements: Set<usize> = self.verdict.statements_at(file, positions);
		self.crew.with_lane(member, file, |lane| {
			for at in statements {
				let statement = at..at + 1;
				let find = || self.errors_in(member, lane.checker(), source, Some(std::slice::from_ref(&statement)));
				self.baselines[member].learn(file, Piece::Statement(at), find);
			}
		});
	}

	pub(super) fn only_new(&self, member: usize, file: FileId, errors: Vec<Problem>) -> Vec<Problem> {
		let Some(source) = self.file_in(member, file).filter(|_| !errors.is_empty()) else { return errors };
		let before = &self.baselines[member];
		if self.can_be_split(member, source) {
			self.learn_errors_near(member, file, &errors);
		}
		let unexplained = before.only_new(file, errors);
		if unexplained.is_empty() {
			return unexplained;
		}
		let find = |lane: &mut Lane| self.errors_in(member, lane.checker(), source, None);
		before.learn(file, Piece::Whole, || self.crew.with_lane(member, file, find));
		before.only_new(file, unexplained)
	}
}
