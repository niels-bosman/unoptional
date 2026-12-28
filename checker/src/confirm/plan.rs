use std::ops::Range;
use std::sync::{Arc, Mutex};

use tsrs_ast::SourceFile;
use tsrs_core::{P, ScriptKind};

use super::draft::can_blank;
use super::jobs::{FileCheck, Job, Progress, Purpose, Round};
use super::rounds::searching;
use super::{Candidates, Checked, Confirm, after_an_optional, without};
use crate::evidence::{Candidate, Parts, Reached};
use crate::facts::{FileId, Key, Set};
use crate::syntax::length_of;
use crate::threads::{both, parallel, threads};

const SLOW: u64 = 200_000;

fn ranges_of(statements: &[usize]) -> Vec<Range<usize>> {
	let mut ranges: Vec<Range<usize>> = Vec::new();
	for &at in statements {
		match ranges.last_mut() {
			Some(last) if last.end == at => last.end += 1,
			_ => ranges.push(at..at + 1),
		}
	}
	ranges
}

impl Confirm {
	fn untestable_in(&self, member: usize, candidates: &Candidates) -> Set<Key> {
		let is_untestable = |candidate: &&&'static Candidate| {
			self.file_in(member, candidate.key.file)
				.is_some_and(|file| !candidate.blanks.iter().all(|edit| can_blank(file, edit)))
		};
		candidates.iter().filter(is_untestable).map(|candidate| candidate.key).collect()
	}

	pub(super) fn micros_for(&self, member: usize, file: FileId, bytes: usize) -> u64 {
		600 + self.crew.longest_visit(member, file) + bytes as u64 / 50
	}

	pub(super) fn whole(&self, member: usize, file: FileId) -> FileCheck {
		let source = self.file_in(member, file);
		let bytes = source.map_or(0, |source| source.get().text().len());
		FileCheck::new(file, None, self.micros_for(member, file, bytes))
	}

	fn affected_by(&self, candidates: &Candidates) -> Reached {
		self.verdict.affected_by(candidates.iter().copied())
	}

	fn items_for(&self, member: usize, candidates: &Candidates, reached: &[Reached]) -> Vec<FileCheck> {
		let shortened = self.files_that_may_get_unused_names(member, candidates);
		let mut items: Vec<FileCheck> = Vec::new();
		let mut slowness = 0;
		let files = self.crew.world.files;
		let is_checked =
			|file: &&P<SourceFile>| self.checked == Checked::Everything || !files.is_test(files.id(**file));
		for &file in self.crew.members[member].claimed.iter().filter(is_checked) {
			if let Some(mut item) = self.item_for(member, file, reached, &shortened) {
				item.micros += std::mem::take(&mut slowness);
				items.push(item);
			} else {
				let longest = self.crew.longest_visit(member, files.id(file));
				slowness += if longest > SLOW { longest } else { 0 };
			}
		}
		items
	}

	fn files_that_may_get_unused_names(&self, member: usize, candidates: &Candidates) -> Set<FileId> {
		let options = self.program(member).options();
		if !options.no_unused_locals.is_true() && !options.no_unused_parameters.is_true() {
			return Set::default();
		}
		let removes_more_than_a_mark =
			|candidate: &&&'static Candidate| candidate.blanks.iter().any(|edit| edit.end - edit.start > 1);
		candidates.iter().filter(removes_more_than_a_mark).map(|candidate| candidate.key.file).collect()
	}

	pub(super) fn can_be_split(&self, member: usize, source: P<SourceFile>) -> bool {
		matches!(source.get().script_kind.get(), ScriptKind::TS | ScriptKind::TSX)
			&& source.get().span_map().is_none()
			&& source.get().comment_directives.get().is_empty()
			&& !self.program(member).skip_type_checking(source, false)
	}

	fn item_for(
		&self,
		member: usize,
		source: P<SourceFile>,
		reached: &[Reached],
		shortened: &Set<FileId>,
	) -> Option<FileCheck> {
		let file = self.crew.world.files.id(source);
		let can_be_split = !shortened.contains(&file) && self.can_be_split(member, source);
		match self.verdict.affected_by_all(reached, file) {
			Parts::Statements(statements) if statements.is_empty() => None,
			Parts::Statements(statements) if can_be_split => {
				let nodes = source.get().statements().nodes();
				let bytes = statements.iter().filter_map(|&at| nodes.get(at)).map(|&node| length_of(node)).sum();
				Some(FileCheck::new(file, Some(ranges_of(&statements)), self.micros_for(member, file, bytes)))
			}
			_ => Some(self.whole(member, file)),
		}
	}

	pub(super) fn job(
		&self,
		member: usize,
		candidates: Candidates,
		changed: Option<&Candidates>,
		failing: &Set<FileId>,
	) -> Option<Job> {
		if candidates.is_empty() {
			return None;
		}
		let (reached, changed) = both(|| self.affected_by(&candidates), || changed.map(|own| self.affected_by(own)));
		let reached: Vec<Reached> = changed.into_iter().chain([reached]).collect();
		let mut items = self.items_for(member, &candidates, &reached);
		items.retain(|item| !failing.contains(&item.file));
		items.extend(failing.iter().map(|&file| self.whole(member, file)));
		(!items.is_empty()).then(|| self.job_for(member, candidates, items))
	}

	pub(super) fn job_for(&self, member: usize, candidates: Candidates, items: Vec<FileCheck>) -> Job {
		let edited = self.edited(member, &candidates);
		self.recalled(Job { member, items, candidates, edited, errors: Mutex::default(), purpose: Purpose::Confirm })
	}

	pub(super) fn first_round(&self, candidates: &Candidates, left_out: Option<&Candidates>) -> Round {
		let members: Vec<usize> = (0..self.crew.members.len()).collect();
		let planned = parallel(&members, threads(), |&at| {
			let loaded = &self.crew.members[at].loaded;
			let is_present =
				|candidate: &&&'static Candidate| candidate.is_testable() && loaded.contains(&candidate.key.file);
			let present: Candidates = candidates.iter().filter(is_present).copied().collect();
			let untestable = self.untestable_in(at, &present);
			let testable = without(&present, &untestable);
			let refused = after_an_optional(&testable);
			let applied = without(&testable, &refused);
			let job = self.job(at, applied.clone(), left_out, &Set::default());
			(untestable.into_iter().chain(refused), job, applied)
		});
		let mut round = Round::default();
		for (untestable, job, applied) in planned {
			round.breaking.extend(untestable);
			round.progress.push(Progress { applied, failing: Set::default(), is_busy: job.is_some() });
			round.jobs.extend(job.map(|job| Arc::new(searching(job))));
		}
		round
	}
}
