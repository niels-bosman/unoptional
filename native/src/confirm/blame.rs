use super::Candidates;
use super::problems::Problem;
use crate::evidence::Candidate;

fn is_at_place(problem: &Problem, candidate: &Candidate) -> bool {
	problem.places.iter().any(|place| {
		place.file == Some(candidate.key.file)
			&& place.position >= candidate.start
			&& candidate.blanks.iter().any(|edit| place.position <= edit.end)
	})
}

pub fn blame(problem: &Problem, candidates: &Candidates) -> Candidates {
	let at_place: Candidates = candidates.iter().copied().filter(|candidate| is_at_place(problem, candidate)).collect();
	if !at_place.is_empty() {
		return at_place;
	}
	let by_name: Candidates = candidates
		.iter()
		.copied()
		.filter(|candidate| problem.names.iter().any(|name| name == candidate.name))
		.collect();
	if !by_name.is_empty() {
		return by_name;
	}
	let is_before = |candidate: &&&Candidate| {
		Some(candidate.key.file) == problem.spot.file && candidate.start < problem.spot.position
	};
	candidates.iter().rev().find(is_before).copied().into_iter().collect()
}
