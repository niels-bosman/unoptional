use std::ops::Range;

use super::errors::Errors;
use super::jobs::Job;
use super::problems::{Problem, is_too_deep};
use super::{Candidates, Confirm, keys_of, without};
use crate::evidence::Candidate;
use crate::facts::{FileId, Set, words_in};
use crate::threads::{parallel, threads};

const TRIED_AT_ONCE: usize = 16;

struct Hunt {
	file: FileId,
	ordered: Candidates,
	reaching: usize,
	range: Range<usize>,
}

pub fn files_to_search(errors: &Errors, job: &Job) -> Vec<FileId> {
	let mut files: Vec<FileId> = errors.iter().map(|(file, _)| *file).collect();
	if errors.iter().flat_map(|(_, own)| own).any(|&error| is_too_deep(error)) {
		let edited: Set<FileId> = job.candidates.iter().map(|candidate| candidate.key.file).collect();
		files.extend(job.items.iter().map(|item| item.file).filter(|file| edited.contains(file)));
		files.sort_unstable();
		files.dedup();
	}
	files
}

impl Hunt {
	fn ends(&self) -> Vec<usize> {
		let tries_all_reaching = self.range.start < self.reaching && self.reaching < self.range.end;
		let range = self.range.start..if tries_all_reaching { self.reaching } else { self.range.end };
		let step = range.len().div_ceil(TRIED_AT_ONCE);
		range.clone().skip(step).step_by(step).chain(tries_all_reaching.then_some(range.end)).collect()
	}

	fn narrow_to(&mut self, ends: &[usize], first_broken: Option<usize>) {
		let last_good = first_broken.unwrap_or(ends.len()).checked_sub(1);
		let start = last_good.map_or(self.range.start, |at| ends[at]);
		let end = first_broken.map_or(self.range.end, |at| ends[at]);
		self.range = start..end;
	}

	fn suspects(&self) -> &[&'static Candidate] {
		&self.ordered[self.range.clone()]
	}
}

impl Confirm {
	pub(super) fn search(&self, member: usize, files: Vec<FileId>, suspects: &Candidates) -> Candidates {
		let (mut files, mut left, mut breaking) = (files, suspects.clone(), Candidates::new());
		while !files.is_empty() && !left.is_empty() {
			let edited = self.edited(member, &left);
			let tries: Vec<_> = files.iter().map(|&file| (edited, file)).collect();
			let problems = self.problems_alone(member, &tries);
			let broken: Vec<_> = files.into_iter().zip(problems).filter(|(_, problems)| !problems.is_empty()).collect();
			let found = self.breaking_each(member, &broken, &left);
			left = without(&left, &keys_of(&found));
			breaking.extend(found);
			files = broken.into_iter().map(|(file, _)| file).collect();
			files.retain(|&file| !self.reaching(file, &left).is_empty());
		}
		breaking
	}

	fn breaking_each(&self, member: usize, broken: &[(FileId, Vec<Problem>)], suspects: &Candidates) -> Candidates {
		let mut found = Candidates::new();
		let mut hunts: Vec<Hunt> = Vec::new();
		for (file, problems) in broken {
			let blamed = self.blamed_for(problems, suspects);
			if blamed.is_empty() {
				hunts.push(self.hunt(*file, problems, suspects));
			}
			found.extend(blamed);
		}
		loop {
			let (caught, hunted): (Vec<Hunt>, Vec<Hunt>) = hunts.into_iter().partition(|hunt| hunt.range.len() == 1);
			found.extend(caught.iter().flat_map(Hunt::suspects));
			if hunted.is_empty() {
				return found;
			}
			hunts = self.narrow(member, hunted, &mut found);
		}
	}

	fn narrow(&self, member: usize, hunts: Vec<Hunt>, found: &mut Candidates) -> Vec<Hunt> {
		let ends: Vec<Vec<usize>> = hunts.iter().map(Hunt::ends).collect();
		let prefixes: Vec<(&Hunt, usize)> =
			hunts.iter().zip(&ends).flat_map(|(hunt, ends)| ends.iter().map(move |&end| (hunt, end))).collect();
		let tries =
			parallel(&prefixes, threads(), |(hunt, end)| (self.edited(member, &hunt.ordered[..*end]), hunt.file));
		let mut problems = self.problems_alone(member, &tries).into_iter();
		let mut left = Vec::new();
		for (mut hunt, ends) in hunts.into_iter().zip(ends) {
			let tried: Vec<Vec<Problem>> = problems.by_ref().take(ends.len()).collect();
			let first_broken = tried.iter().position(|problems| !problems.is_empty());
			hunt.narrow_to(&ends, first_broken);
			let blamed = first_broken.map(|at| self.blamed_for(&tried[at], hunt.suspects())).unwrap_or_default();
			if blamed.is_empty() {
				left.push(hunt);
			}
			found.extend(blamed);
		}
		left
	}

	fn hunt(&self, file: FileId, problems: &[Problem], suspects: &Candidates) -> Hunt {
		let named: Set<&str> = problems.iter().flat_map(|problem| &problem.names).map(String::as_str).collect();
		let words: Set<&str> = words_in(self.crew.world.files.text(file)).collect();
		let is_likely = |candidate: &&'static Candidate| {
			candidate.key.file == file || named.contains(candidate.name) || words.contains(candidate.name)
		};
		let reaching = self.reaching(file, suspects);
		let mut ordered = suspects.clone();
		ordered.sort_by_key(|candidate| (!reaching.contains(&candidate.key), !is_likely(candidate)));
		Hunt { file, reaching: reaching.len(), range: 0..if reaching.len() == 1 { 1 } else { ordered.len() }, ordered }
	}
}
