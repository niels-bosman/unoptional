use std::sync::{Arc, Mutex};

use tsrs_checker::Checker;

use super::errors::{Errors, errors_in, errors_in_statements};
use super::jobs::{FileCheck, Job, Outdated, Round};
use super::search::blamed_for;
use super::{Candidates, Confirm, keys_of, without};
use crate::facts::{FileId, Key, Set};
use crate::lane::{Lane, MICROS_BEFORE_TYPES};
use crate::threads::{Block, spread};

impl Confirm {
	fn check(&self, job: &Job, at: usize, checker: &mut Checker) {
		let FileCheck { file, statements, .. } = &job.items[at];
		let Some(source) = self.file_in(job.member, *file) else { return };
		let source = job.edited.latest(source);
		let errors = match statements {
			Some(statements) => errors_in_statements(checker, source, statements),
			None => errors_in(self.program(job.member), checker, source),
		};
		if !errors.is_empty() {
			self.learn_errors_before(job.member, *file);
			job.errors.lock().unwrap().push((*file, errors));
		}
	}

	fn check_again(&self, round: &Mutex<Round>, add: &dyn Fn(Vec<Block>)) {
		loop {
			let outdated = round.lock().unwrap().take_outdated();
			if outdated.is_empty() {
				return;
			}
			for Outdated { member, changed, rest } in outdated {
				let job = self.job(member, rest, &changed);
				let blocks = round.lock().unwrap().start(member, job);
				add(blocks);
			}
		}
	}

	fn search_in(&self, job: &Job, errors: Errors, round: &Mutex<Round>, add: &dyn Fn(Vec<Block>)) {
		let problems = self.problems_in(errors);
		let files = self.files_to_search(&problems, &job.candidates, &job.items);
		let blamed = blamed_for(&problems, &job.candidates);
		let left = without(&job.candidates, &keys_of(&blamed));
		let tell = |breaking: &Candidates| {
			round.lock().unwrap().breaking.extend(breaking.iter().map(|candidate| candidate.key));
			self.check_again(round, add);
		};
		tell(&blamed);
		tell(&self.search(job, self.problems_with(job.member, &left, &files), left));
	}

	fn finish(&self, queue: usize, round: &Mutex<Round>, add: &dyn Fn(Vec<Block>)) {
		let job = round.lock().unwrap().jobs[queue].clone();
		let mut errors = std::mem::take(&mut *job.errors.lock().unwrap());
		errors.sort_by_key(|(file, _)| *file);
		let errors = self.baselines[job.member].only_new(errors);
		let has_to_search = {
			let mut round = round.lock().unwrap();
			let has_to_search = queue < round.jobs_that_search;
			let progress = &mut round.progress[job.member];
			progress.is_busy = false;
			if !has_to_search {
				let checked: Set<FileId> = job.items.iter().map(|item| item.file).collect();
				progress.failing.retain(|file| !checked.contains(file));
				progress.failing.extend(errors.iter().map(|(file, _)| *file));
			}
			has_to_search
		};
		if has_to_search {
			self.search_in(&job, errors, round, add);
		} else {
			self.check_again(round, add);
		}
	}

	fn check_all(&self, round: Round) -> Round {
		let blocks = round.jobs.iter().enumerate().map(|(queue, job)| job.block(queue)).collect();
		let round = Mutex::new(round);
		let job = |queue: usize| round.lock().unwrap().jobs[queue].clone();
		let checkers = self.crew.new_lanes(|queue| Lane::new(job(queue).edited, self.crew.world.files));
		spread(
			blocks,
			&checkers,
			MICROS_BEFORE_TYPES,
			|place, lane, (): &mut ()| lane.run(|lane| self.check(&job(place.queue), place.at, lane.checker())),
			|queue, add| {
				checkers.close(queue);
				self.finish(queue, &round, add);
			},
		);
		drop(checkers);
		round.into_inner().unwrap()
	}

	pub(super) fn breaking_among(&self, candidates: &Candidates) -> Set<Key> {
		let mut round = self.first_round(candidates);
		while !round.jobs.is_empty() {
			round.jobs_that_search = round.jobs.len();
			round = self.check_all(round);
			round.jobs.clear();
			for (member, progress) in round.progress.iter_mut().enumerate() {
				let failing = std::mem::take(&mut progress.failing);
				progress.is_busy = !failing.is_empty();
				if progress.is_busy {
					let mut files: Vec<FileId> = failing.into_iter().collect();
					files.sort_unstable();
					let items = files.into_iter().map(|file| FileCheck {
						file,
						statements: None,
						micros: self.micros_for(file, 0),
					});
					round.jobs.push(Arc::new(self.job_for(member, progress.applied.clone(), items.collect())));
				}
			}
		}
		round.breaking
	}
}
