use std::ops::Range;
use std::sync::{Arc, Mutex};

use super::Candidates;
use super::edited::Edited;
use super::errors::Errors;
use crate::facts::{FileId, Key, Set};
use crate::threads::{Block, Item};

pub struct FileCheck {
	pub file: FileId,
	pub statements: Option<Vec<Range<usize>>>,
	pub micros: u64,
}

pub struct Job {
	pub member: usize,
	pub items: Vec<FileCheck>,
	pub candidates: Candidates,
	pub edited: &'static Edited,
	pub errors: Mutex<Errors>,
}

pub struct Progress {
	pub applied: Candidates,
	pub failing: Set<FileId>,
	pub is_busy: bool,
}

pub struct Round {
	pub jobs: Vec<Arc<Job>>,
	pub jobs_that_search: usize,
	pub progress: Vec<Progress>,
	pub breaking: Set<Key>,
}

impl Job {
	pub fn block(&self, queue: usize) -> Block {
		let items = self.items.iter().enumerate();
		Block { queue, items: items.map(|(at, item)| Item { at, micros: item.micros }).collect(), lane: None }
	}
}

pub struct Outdated {
	pub member: usize,
	pub changed: Candidates,
	pub rest: Candidates,
}

impl Round {
	pub fn take_outdated(&mut self) -> Vec<Outdated> {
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
			Some(Outdated { member, changed, rest })
		});
		outdated.collect()
	}

	pub fn start(&mut self, member: usize, job: Option<Job>) -> Vec<Block> {
		self.progress[member].is_busy = job.is_some();
		let block = job.map(|job| {
			let block = job.block(self.jobs.len());
			self.jobs.push(Arc::new(job));
			block
		});
		block.into_iter().collect()
	}
}
