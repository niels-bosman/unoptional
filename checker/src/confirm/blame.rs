use std::sync::Arc;

use super::problems::Problem;
use super::{Candidates, Confirm};
use crate::evidence::Candidate;
use crate::facts::{FileId, Key, Set};
use crate::threads::{parallel, threads};

fn is_at_place(problem: &Problem, candidate: &Candidate) -> bool {
	problem.places.iter().any(|place| {
		place.file == Some(candidate.key.file)
			&& place.position >= candidate.start
			&& candidate.blanks.iter().any(|edit| place.position <= edit.end)
	})
}

impl Confirm {
	fn can_reach(&self, candidate: &Candidate, file: FileId) -> bool {
		let reached = Arc::clone(self.reached.lock().unwrap().entry(candidate.key).or_default());
		reached.get_or_init(|| self.verdict.affected_by(std::iter::once(candidate.key)).files()).contains(&file)
	}

	pub(super) fn reaching(&self, file: FileId, candidates: &Candidates) -> Set<Key> {
		let found = parallel(candidates, threads(), |candidate| self.can_reach(candidate, file));
		candidates.iter().zip(found).filter(|(_, reaches)| *reaches).map(|(candidate, _)| candidate.key).collect()
	}

	fn blame(&self, problem: &Problem, candidates: &[&'static Candidate]) -> Candidates {
		let at_place: Candidates =
			candidates.iter().copied().filter(|candidate| is_at_place(problem, candidate)).collect();
		if !at_place.is_empty() {
			return at_place;
		}
		let named = self.named_in(problem, candidates);
		if named.len() == 1 { named } else { Candidates::new() }
	}

	fn named_in(&self, problem: &Problem, candidates: &[&'static Candidate]) -> Candidates {
		let is_named = |candidate: &&&'static Candidate| {
			problem.names.iter().any(|name| name == candidate.name)
				&& problem.spot.file.is_none_or(|file| self.can_reach(candidate, file))
		};
		candidates.iter().filter(is_named).copied().collect()
	}

	pub(super) fn blamed_for(&self, problems: &[Problem], suspects: &[&'static Candidate]) -> Candidates {
		let mut seen = Set::default();
		let found = problems.iter().flat_map(|problem| self.blame(problem, suspects));
		found.filter(|candidate| seen.insert(candidate.key)).collect()
	}
}
