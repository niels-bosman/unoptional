use rustc_hash::FxHashMap;

use super::{Lane, Proof};
use crate::syntax::N;

const NOTHING: usize = usize::MAX;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Asked {
	Value,
	Whole,
	Holder,
	HolderApart,
	Result,
	Untyped,
}

type Question = (N, Asked, Proof);

pub(super) struct Doubts {
	known: FxHashMap<Question, (bool, usize)>,
	open: FxHashMap<Question, usize>,
	assumed: Vec<Question>,
	rests_on: usize,
}

impl Default for Doubts {
	fn default() -> Doubts {
		Doubts { known: FxHashMap::default(), open: FxHashMap::default(), assumed: Vec::new(), rests_on: NOTHING }
	}
}

impl Doubts {
	fn recall(&mut self, question: &Question) -> Option<bool> {
		let in_progress = self.open.get(question).map(|&depth| (false, depth));
		let (answer, rests_on) = self.known.get(question).copied().or(in_progress)?;
		self.rests_on = self.rests_on.min(rests_on);
		Some(answer)
	}

	fn settle(&mut self, question: Question, answer: bool, depth: usize, assumed_before: usize) {
		let is_sure = answer || self.rests_on >= depth;
		if is_sure {
			self.rests_on = NOTHING;
			for assumed in self.assumed.split_off(assumed_before) {
				if answer {
					self.known.remove(&assumed);
				} else {
					self.known.insert(assumed, (false, NOTHING));
				}
			}
		} else {
			for assumed in &self.assumed[assumed_before..] {
				self.known.insert(*assumed, (false, self.rests_on));
			}
			self.assumed.push(question);
		}
		self.known.insert(question, (answer, self.rests_on));
	}
}

impl Lane {
	pub(super) fn remembered(
		&mut self,
		(node, asked): (N, Asked),
		proof: Proof,
		answer: impl FnOnce(&mut Lane) -> bool,
	) -> bool {
		let question = (node, asked, proof);
		if let Some(known) = self.doubts.recall(&question) {
			return known;
		}
		let (depth, assumed_before) = (self.doubts.open.len(), self.doubts.assumed.len());
		let rested_on = std::mem::replace(&mut self.doubts.rests_on, NOTHING);
		self.doubts.open.insert(question, depth);
		let answer = answer(self);
		self.doubts.open.remove(&question);
		self.doubts.settle(question, answer, depth, assumed_before);
		self.doubts.rests_on = self.doubts.rests_on.min(rested_on);
		answer
	}

	pub fn forget_nodes(&mut self) {
		self.types_at.clear();
		self.origins.clear();
		self.doubts = Doubts::default();
	}
}
