use super::index::Index;
use super::reach::{Parts, Reached};
use super::stages::Case;
use super::survey::Survey;
use crate::facts::Key;
use crate::lane::{Lane, Search};
use crate::syntax::{N, offset};

impl Survey {
	pub fn place_of(&self, node: N) -> Key {
		Key::site(self.id, self.statement_at(offset(node.pos())) as u32)
	}
}

impl Index {
	pub fn may_be_offered_at(&self, lane: &mut Lane, node: N, search: Search) -> bool {
		!self.holds_sources || lane.may_offer(node, search, &self.candidates)
	}
}

impl Case<'_> {
	fn may_offer(&self, place: Key, index: &Index) -> bool {
		self.ledger
			.offers
			.get(&place)
			.is_none_or(|offered| !index.holds_sources || offered.iter().any(|&key| index.candidates.has(key)))
	}

	pub(super) fn parts_that_may_supply(&self, survey: &Survey, index: &Index, files: &Reached) -> Parts {
		let mut places: Vec<Key> = Vec::new();
		if files.has(survey.id) {
			let classes = survey.bases.iter().map(|(class, _)| class);
			let nodes = survey.literals.iter().chain(&survey.changes).chain(classes).chain(&survey.flows);
			places.extend(nodes.map(|&node| survey.place_of(node)));
			places.sort_unstable();
			places.dedup();
			places.retain(|&place| self.may_offer(place, index));
		}
		if places.is_empty() {
			return Parts::Statements(Vec::new());
		}
		files.parts_of(survey).shared_with(Parts::Statements(places.iter().map(|place| place.pos as usize).collect()))
	}
}
