use crate::confirm::Confirm;
use crate::evidence::Judgement;
use crate::finding::{Finding, Status};

pub struct Tried {
	pub together: Vec<usize>,
	pub stuck: Vec<usize>,
}

fn fixable_in(findings: &[Finding]) -> Vec<usize> {
	(0..findings.len()).filter(|&at| findings[at].status == Status::Fixable).collect()
}

impl Tried {
	pub fn new(confirm: &Confirm, reported: &[&'static Judgement], findings: &[Finding]) -> Tried {
		let candidates = |is_fixable: bool| {
			let found = reported.iter().zip(findings);
			let found = found.filter(|(_, finding)| (finding.status == Status::Fixable) == is_fixable);
			found.map(|(judgement, _)| judgement.candidate).collect::<Vec<_>>()
		};
		let breaking = confirm.breaking_without(&candidates(false), &candidates(true));
		let together = fixable_in(findings);
		let is_stuck = |at: &usize| breaking.contains(&reported[*at].candidate.key);
		let stuck = together.iter().copied().filter(is_stuck).collect();
		Tried { together, stuck }
	}

	pub fn covers(&self, findings: &[Finding]) -> bool {
		self.together == fixable_in(findings)
	}

	pub fn mark(&self, findings: &mut [Finding]) {
		for &at in &self.stuck {
			findings[at].status = Status::Manual;
		}
	}
}
