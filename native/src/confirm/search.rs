use super::blame::blame;
use super::jobs::{FileCheck, Job};
use super::problems::Problem;
use super::{Candidates, Confirm, keys_of, without};
use crate::evidence::Candidate;
use crate::facts::{FileId, Set, words_in};
use crate::threads::parallel;

const TRIED_AT_ONCE: usize = 16;

pub(super) fn blamed_for(problems: &[Problem], suspects: &Candidates) -> Candidates {
	let mut seen = Set::default();
	let found = problems.iter().flat_map(|problem| blame(problem, suspects));
	found.filter(|candidate| seen.insert(candidate.key)).collect()
}

impl Confirm {
	pub(super) fn files_to_search(
		&self,
		problems: &[Problem],
		candidates: &Candidates,
		items: &[FileCheck],
	) -> Vec<FileId> {
		let mut chosen: Vec<FileId> = Vec::new();
		let mut seen = Set::default();
		chosen.extend(problems.iter().filter_map(|problem| problem.spot.file).filter(|file| seen.insert(*file)));
		if problems.iter().any(|problem| problem.is_too_deep) {
			let edited: Set<FileId> = candidates.iter().map(|candidate| candidate.key.file).collect();
			chosen
				.extend(items.iter().map(|item| item.file).filter(|file| edited.contains(file) && seen.insert(*file)));
		}
		chosen
	}

	pub(super) fn search(&self, job: &Job, problems: Vec<Problem>, suspects: Candidates) -> Candidates {
		let (mut problems, mut left, mut breaking) = (problems, suspects, Candidates::new());
		while !problems.is_empty() && !left.is_empty() {
			let files = self.files_to_search(&problems, &left, &job.items);
			let mut found = blamed_for(&problems, &left);
			if found.is_empty() {
				found = self.first_to_break(job.member, &files, self.likely_first(&left, &problems));
			}
			left = without(&left, &keys_of(&found));
			breaking.extend(found);
			problems = self.problems_with(job.member, &left, &files);
		}
		breaking
	}

	fn first_to_break(&self, member: usize, files: &[FileId], ordered: Candidates) -> Candidates {
		let mut range = 0..ordered.len();
		while range.len() > 1 {
			let size = range.len().div_ceil(TRIED_AT_ONCE);
			let ends: Vec<usize> = range.clone().skip(size).step_by(size).collect();
			let at_once = self.crew.checkers_that_fit();
			let tried = parallel(&ends, at_once, |&end| (end, self.problems_with(member, &ordered[..end], files)));
			let Some((end, problems)) = tried.into_iter().find(|(_, problems)| !problems.is_empty()) else {
				range = ends[ends.len() - 1]..range.end;
				continue;
			};
			range = end - size..end;
			let blamed = blamed_for(&problems, &ordered[range.clone()].to_vec());
			if !blamed.is_empty() {
				return blamed;
			}
		}
		ordered[range].to_vec()
	}

	fn likely_first(&self, suspects: &Candidates, problems: &[Problem]) -> Candidates {
		let broken: Set<FileId> = problems.iter().filter_map(|problem| problem.spot.file).collect();
		let words: Set<&str> = broken.iter().flat_map(|&file| words_in(self.crew.world.files.text(file))).collect();
		let is_likely = |candidate: &&Candidate| broken.contains(&candidate.key.file) || words.contains(candidate.name);
		let (likely, unlikely): (Candidates, Candidates) = suspects.iter().copied().partition(is_likely);
		[likely, unlikely].concat()
	}
}
