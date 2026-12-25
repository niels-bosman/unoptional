use std::ops::Range;

use super::Candidates;
use super::problems::Problem;
use crate::evidence::Candidate;

const TRIED_AT_ONCE: usize = 16;

#[derive(Clone)]
pub struct Hunt {
	ordered: Candidates,
	reaching: usize,
	range: Range<usize>,
}

impl Hunt {
	pub fn new(ordered: Candidates, reaching: usize) -> Hunt {
		let range = 0..if reaching == 1 { 1 } else { ordered.len() };
		Hunt { ordered, reaching, range }
	}

	pub fn has_caught(&self) -> bool {
		self.range.len() == 1
	}

	pub fn ends(&self) -> Vec<usize> {
		let tries_all_reaching = self.range.start < self.reaching && self.reaching < self.range.end;
		let range = self.range.start..if tries_all_reaching { self.reaching } else { self.range.end };
		let step = range.len().div_ceil(TRIED_AT_ONCE);
		range.clone().skip(step).step_by(step).chain(tries_all_reaching.then_some(range.end)).collect()
	}

	pub fn narrow_to(&mut self, ends: &[usize], tried: &[Vec<Problem>]) -> Option<usize> {
		let first_broken = tried.iter().position(|problems| !problems.is_empty());
		let last_good = first_broken.unwrap_or(ends.len()).checked_sub(1);
		let start = last_good.map_or(self.range.start, |at| ends[at]);
		let end = first_broken.map_or(self.range.end, |at| ends[at]);
		self.range = start..end;
		first_broken
	}

	pub fn suspects(&self) -> &[&'static Candidate] {
		&self.ordered[self.range.clone()]
	}

	pub fn up_to(&self, end: usize) -> &[&'static Candidate] {
		&self.ordered[..end]
	}
}
