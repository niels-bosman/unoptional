use tsrs_ast::Kind;

use super::candidates::Candidate;
use super::doubts::record_sources;
use super::ledger::Ledger;
use super::survey::Survey;
use crate::facts::{Key, relate};
use crate::lane::Lane;
use crate::syntax::*;

enum Given {
	Value(N),
	Nothing,
	Unknown,
}

pub struct Call {
	pub node: N,
	pub site: Key,
	pub is_evidence: bool,
}

impl Call {
	fn given_at(&self, index: usize) -> Given {
		let passed = self.node.arguments();
		if passed.iter().take(index + 1).any(|&argument| is(argument, Kind::SpreadElement)) {
			return Given::Unknown;
		}
		passed.get(index).map_or(Given::Nothing, |&value| Given::Value(value))
	}

	pub fn record_argument(
		&self,
		index: usize,
		candidate: &Candidate,
		lane: &mut Lane,
		survey: &Survey,
		ledger: &mut Ledger,
	) {
		let copied = match self.given_at(index) {
			Given::Value(value) if !lane.is_possibly_absent(value, candidate.proof) => {
				if self.is_evidence {
					relate(&mut ledger.suppliers_by_candidate, candidate.key, self.site);
				}
				if !survey.is_test {
					record_sources(&lane.declarations_behind(value, candidate.proof), candidate.key, ledger);
				}
				return;
			}
			Given::Nothing if candidate.proof.against_null || candidate.proof.is_inside() => return,
			Given::Value(value) if !survey.is_test => lane.definitions_copied(value),
			_ => &[],
		};
		if !copied.iter().any(|definition| definition.key == candidate.declaration) {
			ledger.omit(candidate, survey.is_test, self.site);
		}
	}
}
