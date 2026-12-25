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
	crew: &'static Crew,
	verdict: &'static Verdict,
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

impl Confirm {
	pub fn new(crew: &'static Crew, verdict: &'static Verdict, checked: Checked) -> Confirm {
		let baselines = || crew.members.iter().map(|_| Baseline::default()).collect();
		Confirm {
			checked,
			crew,
			verdict,
			drafts: Box::leak(Box::default()),
			baselines: baselines(),
			baselines_alone: baselines(),
			reached: Mutex::default(),
		}
	}

	fn accepted_among(&self, candidates: &Candidates) -> Set<Key> {
		let breaking = self.breaking_among(candidates);
		let mut accepted: Set<Key> =
			candidates.iter().map(|candidate| candidate.key).filter(|key| !breaking.contains(key)).collect();
		loop {
			let follows_an_optional = |candidate: &&&'static Candidate| match &candidate.role {
				Role::Parameter { earlier_optionals, .. } => {
					!candidate.is_testable() && !earlier_optionals.iter().all(|key| accepted.contains(key))
				}
				_ => false,
			};
			let followers: Vec<Key> =
				candidates.iter().filter(follows_an_optional).map(|candidate| candidate.key).collect();
			let before = accepted.len();
			accepted.retain(|key| !followers.contains(key));
			if accepted.len() == before {
				return accepted;
			}
		}
	}

	pub fn confirm(&self, judgements: &[&'static Judgement]) -> Vec<&'static Judgement> {
		let accepted = self.accepted_among(&judgements.iter().map(|judgement| judgement.candidate).collect());
		judgements.iter().copied().filter(|judgement| accepted.contains(&judgement.candidate.key)).collect()
	}
}
