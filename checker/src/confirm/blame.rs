use std::sync::Arc;

use super::problems::{Problem, is_unused, may_hide_others};
use super::{Candidates, Confirm};
use crate::evidence::Candidate;
use crate::facts::{FileId, Key, Set, words_in};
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
		if is_unused(problem) {
			return self.users_in(problem, candidates).pop().into_iter().collect();
		}
		let required: Candidates =
			candidates.iter().copied().filter(|candidate| candidate.never_passed.is_empty()).collect();
		let missing =
			problem.missing.iter().map(|name| self.only_named(std::slice::from_ref(name), problem, &required));
		let missing: Option<Candidates> = missing.collect();
		missing
			.filter(|missing| !missing.is_empty())
			.or_else(|| self.only_named(&problem.names, problem, candidates).map(|named| vec![named]))
			.unwrap_or_default()
	}

	fn users_in(&self, problem: &Problem, candidates: &[&'static Candidate]) -> Candidates {
		let is_user = |candidate: &&&'static Candidate| {
			let text = self.crew.world.files.text(candidate.key.file);
			let removed = candidate.blanks.iter().filter_map(|edit| text.get(edit.start as usize..edit.end as usize));
			problem.spot.file == Some(candidate.key.file)
				&& removed.flat_map(words_in).any(|word| problem.names.iter().any(|name| name == word))
		};
		candidates.iter().filter(is_user).copied().collect()
	}

	fn only_named(
		&self,
		names: &[String],
		problem: &Problem,
		candidates: &[&'static Candidate],
	) -> Option<&'static Candidate> {
		let is_named = |candidate: &&&'static Candidate| {
			names.iter().any(|name| name == candidate.name)
				&& problem.spot.file.is_none_or(|file| self.can_reach(candidate, file))
		};
		let mut named = candidates.iter().filter(is_named).copied();
		named.next().filter(|_| named.next().is_none())
	}

	pub(super) fn explains(&self, blamed: &[&'static Candidate], problems: &[Problem]) -> bool {
		problems.iter().all(|problem| !may_hide_others(problem) && !self.blame(problem, blamed).is_empty())
	}

	pub(super) fn blamed_for(&self, problems: &[Problem], suspects: &[&'static Candidate]) -> Candidates {
		let mut seen = Set::default();
		let found = problems.iter().flat_map(|problem| self.blame(problem, suspects));
		found.filter(|candidate| seen.insert(candidate.key)).collect()
	}
}
