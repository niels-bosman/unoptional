use rustc_hash::FxHashMap;

use super::{Lane, T};
use crate::facts::{Key, Relation, Set, relate};
use crate::syntax::is_optional;

#[derive(Default)]
pub struct Offers {
	place: Option<Key>,
	noted: Relation<Key, T>,
	by_type: FxHashMap<T, &'static [Key]>,
}

impl Lane {
	pub fn note_offers_at(&mut self, place: Key) {
		self.offers.place = Some(place);
		self.offers.noted.entry(place).or_default();
	}

	pub(super) fn note_offers(&mut self, t: T) {
		if let Some(place) = self.offers.place {
			relate(&mut self.offers.noted, place, t);
		}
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
