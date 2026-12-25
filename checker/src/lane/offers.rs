use rustc_hash::FxHashMap;

use super::{Lane, T};
use crate::evidence::Candidate;
use crate::facts::{Key, Relation, Set, relate};
use crate::syntax::{N, is_optional};

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Search {
	Supplies,
	Removals,
}

#[derive(Default)]
pub struct Offers {
	place: Option<(Key, N, Search)>,
	noted: Relation<Key, T>,
	known: FxHashMap<(N, Search), Vec<T>>,
	by_type: FxHashMap<T, &'static [Key]>,
}

impl Lane {
	pub fn note_offers_at(&mut self, place: Key, node: N, search: Search) {
		self.offers.place = Some((place, node, search));
		self.offers.noted.entry(place).or_default();
		self.offers.known.insert((node, search), Vec::new());
	}

	pub(super) fn note_offers(&mut self, t: T) {
		if let Some((place, node, search)) = self.offers.place {
			relate(&mut self.offers.noted, place, t);
			self.offers.known.entry((node, search)).or_default().push(t);
		}
	}

	pub fn may_offer(&mut self, node: N, search: Search, wanted: &FxHashMap<Key, &'static Candidate>) -> bool {
		let Some(known) = self.offers.known.get(&(node, search)) else { return true };
		known.clone().into_iter().any(|t| self.offered_by(t).iter().any(|key| wanted.contains_key(key)))
	}

	fn offered_by(&mut self, t: T) -> &'static [Key] {
		if let Some(known) = self.offers.by_type.get(&t) {
			return known;
		}
		let names: Vec<&str> = self.checker.get_properties_of_type(t).iter().map(|property| property.name()).collect();
		let mut found: Set<Key> = Set::default();
		for name in names {
			let property = self.checker.get_property_of_type(t, name);
			let declared = property.map_or(&[][..], |property| property.declarations());
			let filled = declared.iter().filter(|&&node| !is_optional(node));
			found.extend(filled.filter_map(|&node| self.definition_of(node)).map(|definition| definition.key));
		}
		let found: &'static [Key] = found.into_iter().collect::<Vec<_>>().leak();
		self.offers.by_type.insert(t, found);
		found
	}

	pub fn take_offers(&mut self) -> Relation<Key, Key> {
		self.offers.place = None;
		let noted = std::mem::take(&mut self.offers.noted);
		let offers = noted.into_iter().map(|(place, types)| {
			let offered = types.into_iter().flat_map(|t| self.offered_by(t)).copied();
			(place, offered.collect())
		});
		offers.collect()
	}
}
