use std::sync::{Arc, Mutex};

use super::errors::Errors;
use super::jobs::{FileCheck, Job, Outdated, Purpose, Round, Rounds};
use super::problems::{Problem, is_too_deep};
use super::search::Search;
use super::{Candidates, Confirm};
use crate::facts::{FileId, Key, Set};
use crate::lane::Lane;
use crate::threads::spread;

fn files_to_search(errors: &Errors, job: &Job) -> Vec<FileId> {
	let mut files: Vec<FileId> = errors.iter().map(|(file, _)| *file).collect();
	if errors.iter().flat_map(|(_, own)| own).any(is_too_deep) {
		let edited: Set<FileId> = job.candidates.iter().map(|candidate| candidate.key.file).collect();
		files.extend(job.items.iter().map(|item| item.file).filter(|file| edited.contains(file)));
		files.sort_unstable();
		files.dedup();
	}
	files
}

impl Confirm {
	fn errors_at(&self, job: &Job, at: usize, lane: &mut Option<Lane>) -> Vec<Problem> {
		let FileCheck { file, statements, known, .. } = &job.items[at];
		if let Some(known) = known {
			return known.clone();
		}
		let Some(source) = self.file_in(job.member, *file) else { return Vec::new() };
		let source = job.edited.latest(source);
		let lane = lane.get_or_insert_with(|| Lane::new(job.edited, self.crew.world.files));
		let errors = lane.run(|lane| self.errors_in(job.member, lane.checker(), source, statements.as_deref()));
		let is_alone = matches!(job.purpose, Purpose::Answer(..));
		let errors = if is_alone { errors } else { self.only_new(job.member, *file, errors) };
		self.remember(&job.items[at], &errors);
		errors
	}

	fn check(&self, job: &Job, at: usize, lane: &mut Option<Lane>, rounds: &Rounds) {
		let file = &job.items[at].file;
		let errors = self.errors_at(job, at, lane);
		if errors.is_empty() {
			return;
		}
		job.errors.lock().unwrap().push((*file, errors));
		if let Purpose::Search(search) = &job.purpose {
			self.search_file(search, *file, rounds);
		}
	}

	pub(super) fn check_again(&self, rounds: &Rounds) {
		loop {
			let outdated = rounds.take_outdated();
			if outdated.is_empty() {
				return;
			}
			for Outdated { member, changed, rest, failing } in outdated {
				rounds.start(member, self.job(member, rest, Some(&changed), &failing));
			}
		}
	}

	fn finish(&self, queue: usize, rounds: &Rounds) {
		let job = rounds.job(queue);
		let mut errors = std::mem::take(&mut *job.errors.lock().unwrap());
		errors.sort_by_key(|(file, _)| *file);
		match &job.purpose {
			Purpose::Answer(question, at) => self.answer(question, *at, errors, rounds),
			Purpose::Search(search) => self.search_rest(search, &files_to_search(&errors, &job), rounds),
			Purpose::Confirm => {
				rounds.fail(job.member, errors.iter().map(|(file, _)| *file));
				self.check_again(rounds);
			}
		}
	}

	fn check_all(&self, round: Round) -> Round {
		let blocks = round.jobs.iter().enumerate().map(|(queue, job)| job.block(queue)).collect();
		let round = Mutex::new(round);
		let job = |queue: usize| Arc::clone(&round.lock().unwrap().jobs[queue]);
		let checkers = self.crew.new_lanes(|_| None);
		spread(
			blocks,
			&checkers,
			|queue, is_new_lane| {
				if is_new_lane { self.crew.pace.micros_to_warm_up(job(queue).member) } else { 0 }
			},
			|place, lane, (): &mut (), add| {
				let rounds = Rounds { round: &round, add };
				self.check(&job(place.queue), place.at, lane, &rounds);
			},
			|queue, add| {
				checkers.close(queue);
				self.finish(queue, &Rounds { round: &round, add });
			},
		);
		drop(checkers);
		round.into_inner().unwrap()
	}

	fn jobs_for_failing(&self, round: &mut Round) {
		round.jobs.clear();
		for (member, progress) in round.progress.iter_mut().enumerate() {
			let mut files: Vec<FileId> = std::mem::take(&mut progress.failing).into_iter().collect();
			progress.is_busy = !files.is_empty();
			if progress.is_busy {
				files.sort_unstable();
				let items = files.into_iter().map(|file| self.whole(member, file));
				let job = self.job_for(member, progress.applied.clone(), items.collect());
				round.jobs.push(Arc::new(searching(job)));
			}
		}
	}

	pub(super) fn breaking_among(&self, candidates: &Candidates, left_out: Option<&Candidates>) -> Set<Key> {
		let mut round = self.first_round(candidates, left_out);
		while !round.jobs.is_empty() {
			round = self.check_all(round);
			self.jobs_for_failing(&mut round);
		}
		round.breaking
	}
}

pub fn searching(job: Job) -> Job {
	let search = Search::new(job.member, job.candidates.clone(), job.edited);
	Job { purpose: Purpose::Search(Arc::new(search)), ..job }
}
