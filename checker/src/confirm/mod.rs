mod baseline;
mod blame;
mod draft;
mod edited;
mod errors;
mod hunt;
mod jobs;
mod plan;
mod problems;
mod recalled;
mod rounds;
mod search;

use std::sync::{Arc, Mutex, OnceLock};

use rustc_hash::FxHashMap;

use crate::crew::Crew;
use crate::evidence::{Candidate, Judgement, Role, Verdict};
use crate::facts::{FileId, Key, Set};
use baseline::Baseline;
use draft::Drafts;

type Candidates = Vec<&'static Candidate>;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Checked {
	Everything,
	EverythingButTests,
}

pub struct Confirm {
	checked: Checked,
	pub crew: &'static Crew,
	pub verdict: &'static Verdict,
	given: Candidates,
	drafts: &'static Drafts,
	baselines: Vec<Baseline>,
	baselines_alone: Vec<Baseline>,
	reached: Mutex<FxHashMap<Key, Arc<OnceLock<Set<FileId>>>>>,
}

fn keys_of(candidates: &Candidates) -> Set<Key> {
	candidates.iter().map(|candidate| candidate.key).collect()
}

fn without(candidates: &[&'static Candidate], left: &Set<Key>) -> Candidates {
	candidates.iter().copied().filter(|candidate| !left.contains(&candidate.key)).collect()
}

fn after_an_optional(candidates: &Candidates) -> Set<Key> {
	let mut required = keys_of(candidates);
	let mut found = Set::default();
	for candidate in candidates {
		if let Role::Parameter { earlier_optionals, .. } = &candidate.role
			&& !earlier_optionals.iter().all(|key| required.contains(key))
		{
			required.remove(&candidate.key);
			found.insert(candidate.key);
		}
	}
	found
}

impl Confirm {
	pub fn new(crew: &'static Crew, verdict: &'static Verdict, checked: Checked) -> Confirm {
		let baselines = || crew.members.iter().map(|_| Baseline::default()).collect();
		Confirm {
			checked,
			crew,
			verdict,
			given: Vec::new(),
			drafts: Box::leak(Box::default()),
			baselines: baselines(),
			baselines_alone: baselines(),
			reached: Mutex::default(),
		}
	}

	fn accepted_among(&self, candidates: &Candidates, left_out: Option<&Candidates>) -> Set<Key> {
		let accepted = without(candidates, &self.breaking_among(candidates, left_out));
		keys_of(&without(&accepted, &after_an_optional(&accepted)))
	}

	pub fn after(&self, given: &[&'static Candidate]) -> Confirm {
		Confirm { given: given.to_vec(), ..Confirm::new(self.crew, self.verdict, Checked::Everything) }
	}

	pub fn accepted(&self, candidates: &[&'static Candidate]) -> Vec<&'static Candidate> {
		let accepted = self.accepted_among(&candidates.to_vec(), None);
		candidates.iter().copied().filter(|candidate| accepted.contains(&candidate.key)).collect()
	}

	pub fn confirm(&self, judgements: &[&'static Judgement]) -> Vec<&'static Judgement> {
		let accepted = self.accepted_among(&judgements.iter().map(|judgement| judgement.candidate).collect(), None);
		judgements.iter().copied().filter(|judgement| accepted.contains(&judgement.candidate.key)).collect()
	}

	pub fn breaking_without(&self, left_out: &Candidates, accepted: &Candidates) -> Set<Key> {
		let still_accepted = self.accepted_among(accepted, Some(left_out));
		keys_of(&without(accepted, &still_accepted))
	}
}
