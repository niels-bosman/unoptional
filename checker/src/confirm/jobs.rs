use std::ops::Range;
use std::sync::{Arc, Mutex};

use super::Candidates;
use super::edited::Edited;
use super::errors::Errors;
use super::problems::Problem;
use super::search::{Question, Search};
use crate::facts::{FileId, Key, Set};
use crate::threads::{Block, Item};

pub struct FileCheck {
	pub file: FileId,
	pub statements: Option<Vec<Range<usize>>>,
	pub micros: u64,
	pub print: Option<u128>,
	pub known: Option<Vec<Problem>>,
}

pub enum Purpose {
	Confirm,
	Search(Arc<Search>),
	Answer(Arc<Question>, usize),
}

pub struct Job {
	pub member: usize,
	pub items: Vec<FileCheck>,
	pub candidates: Candidates,
	pub edited: &'static Edited,
	pub errors: Mutex<Errors>,
	pub purpose: Purpose,
}

pub struct Progress {
	pub applied: Candidates,
	pub failing: Set<FileId>,
	pub is_busy: bool,
}

#[derive(Default)]
pub struct Round {
	pub jobs: Vec<Arc<Job>>,
	pub progress: Vec<Progress>,
	pub breaking: Set<Key>,
}

pub struct Rounds<'a> {
	pub round: &'a Mutex<Round>,
	pub add: &'a dyn Fn(Vec<Block>),
}

pub struct Outdated {
	pub member: usize,
	pub changed: Candidates,
	pub rest: Candidates,
	pub failing: Set<FileId>,
}

impl FileCheck {
	pub fn new(file: FileId, statements: Option<Vec<Range<usize>>>, micros: u64) -> FileCheck {
		FileCheck { file, statements, micros, print: None, known: None }
	}
}

impl Job {
	pub fn block(&self, queue: usize) -> Block {
		let items = self.items.iter().enumerate();
		Block { queue, items: items.map(|(at, item)| Item { at, micros: item.micros }).collect(), lane: None }
	}
}

impl Round {
	fn take_outdated(&mut self) -> Vec<Outdated> {
		let breaking = &self.breaking;
		let idle = self.progress.iter_mut().enumerate().filter(|(_, progress)| !progress.is_busy);
		let outdated = idle.filter_map(|(member, progress)| {
			let (changed, rest): (Candidates, Candidates) =
				progress.applied.iter().partition(|candidate| breaking.contains(&candidate.key));
			if changed.is_empty() {
				return None;
			}
			progress.is_busy = true;
			progress.applied.clone_from(&rest);
			Some(Outdated { member, changed, rest, failing: std::mem::take(&mut progress.failing) })
		});
		outdated.collect()
	}
}

impl Rounds<'_> {
	pub fn job(&self, queue: usize) -> Arc<Job> {
		Arc::clone(&self.round.lock().unwrap().jobs[queue])
	}

	pub fn add(&self, jobs: Vec<Job>) {
		let mut round = self.round.lock().unwrap();
		let first = round.jobs.len();
		let blocks = jobs.iter().enumerate().map(|(at, job)| job.block(first + at)).collect();
		round.jobs.extend(jobs.into_iter().map(Arc::new));
		drop(round);
		(self.add)(blocks);
	}

	pub fn start(&self, member: usize, job: Option<Job>) {
		self.round.lock().unwrap().progress[member].is_busy = job.is_some();
		self.add(job.into_iter().collect());
	}

	pub fn leave_out(&self, breaking: Set<Key>, member: usize, failing: impl Iterator<Item = FileId>, is_idle: bool) {
		let mut round = self.round.lock().unwrap();
		round.breaking.extend(breaking);
		let progress = &mut round.progress[member];
		progress.failing.extend(failing);
		progress.is_busy &= !is_idle;
	}

	pub fn fail(&self, member: usize, files: impl Iterator<Item = FileId>) {
		let progress = &mut self.round.lock().unwrap().progress[member];
		progress.failing.extend(files);
		progress.is_busy = false;
	}

	pub fn take_outdated(&self) -> Vec<Outdated> {
		self.round.lock().unwrap().take_outdated()
	}
}
