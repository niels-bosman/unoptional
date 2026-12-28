use rustc_hash::FxHashMap;

use super::{Definition, Lane, T};
use crate::evidence::ByDeclaration;
use crate::facts::{Key, Relation, Set, relate, related};
use crate::syntax::N;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Search {
	Supplies,
	Removals,
}

#[derive(Default)]
pub struct Offers {
	place: Option<(Key, N, Search)>,
	noted: Relation<Key, T>,
	contexts: Relation<Key, Key>,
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

	pub fn note_field_at(&mut self, place: Key, field: Definition) {
		self.offers.noted.entry(place).or_default();
		relate(&mut self.offers.contexts, place, field.key);
	}

	pub fn note_context(&mut self, context: Definition) {
		if let Some((place, ..)) = self.offers.place {
			relate(&mut self.offers.contexts, place, context.key);
		}
	}

	pub fn may_offer(&mut self, node: N, search: Search, wanted: &ByDeclaration) -> bool {
		let Some(known) = self.offers.known.get(&(node, search)) else { return true };
		known.clone().into_iter().any(|t| self.offered_by(t).iter().any(|&key| wanted.has(key)))
			|| self.context_filled_by(node).is_some_and(|context| wanted.has(context.key))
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
			found.extend(declared.iter().filter_map(|&node| self.definition_of(node)).map(|definition| definition.key));
		}
		let found: &'static [Key] = found.into_iter().collect::<Vec<_>>().leak();
		self.offers.by_type.insert(t, found);
		found
	}

	pub fn take_offers(&mut self) -> Relation<Key, Key> {
		self.offers.place = None;
		let noted = std::mem::take(&mut self.offers.noted);
		let contexts = std::mem::take(&mut self.offers.contexts);
		let offers = noted.into_iter().map(|(place, types)| {
			let offered = types.into_iter().flat_map(|t| self.offered_by(t));
			(place, offered.chain(related(&contexts, &place)).copied().collect())
		});
		offers.collect()
	}
}
