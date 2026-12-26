use tsrs_ast::SymbolFlags;
use tsrs_checker::{Signature, TypeFlags};
use tsrs_core::P;

use super::{Definition, Lane, T, parts_of};
use crate::facts::{Key, Set};
use crate::syntax::{N, layers_of};

impl Lane {
	pub(super) fn signatures_in(&mut self, t: T, found: &mut Vec<P<Signature>>) {
		if t.flags().intersects(TypeFlags::Object) {
			found.extend(self.call_signatures(t));
		}
		for &part in parts_of(t) {
			self.signatures_in(part, found);
		}
	}

	pub fn is_called_unchecked(&mut self, node: N) -> Option<bool> {
		if self.is_given_something_invented(node) {
			return Some(true);
		}
		let expected = self.expected_at(node)?;
		if expected.flags().intersects(TypeFlags::TypeParameter) {
			return Some(false);
		}
		let mut signatures = Vec::new();
		self.signatures_in(expected, &mut signatures);
		let own = self.type_at(node);
		let mut taken = Vec::new();
		self.signatures_in(own, &mut taken);
		Some(
			signatures.is_empty()
				|| !self.types_loosened(&taken, &signatures).is_empty()
				|| signatures.into_iter().any(|signature| {
					(0..signature.parameters().len()).any(|at| {
						let t = self.checker.get_type_at_position_exported(signature, at);
						self.is_unchecked(t)
					})
				}),
		)
	}

	pub(super) fn without_null_or_promise(&mut self, t: T) -> T {
		let value = if t.is_union() { self.checker.get_non_nullable_type(t) } else { t };
		let mut parts =
			parts_of(value).iter().filter(|part| part.symbol().is_none_or(|symbol| symbol.name() != "PromiseLike"));
		match (parts.next(), parts.next()) {
			(Some(&only), None) if value.is_union() => only,
			_ => value,
		}
	}

	fn properties_among(&mut self, t: T, names: &Set<&'static str>) -> Vec<(&'static str, &'static [Definition])> {
		let properties = self.checker.get_properties_of_type(t).iter();
		let wanted: Vec<&'static str> = properties.filter_map(|property| names.get(property.name()).copied()).collect();
		let found = wanted.into_iter().filter_map(|name| {
			let property = self.checker.get_property_of_type(t, name)?;
			Some((name, self.definitions_of_symbol(property)))
		});
		found.collect()
	}

	pub fn properties_at(
		&mut self,
		holder: N,
		names: &Set<&'static str>,
	) -> Vec<(&'static str, &'static [Definition])> {
		let mut found = Vec::new();
		for layer in layers_of(holder) {
			let t = self.type_at(layer);
			let t = self.checker.get_base_constraint_of_type(t).unwrap_or(t);
			let members = if t.is_union() { parts_of(t).to_vec() } else { vec![t] };
			for member in members {
				self.note_offers(member);
				found.extend(self.properties_among(member, names));
			}
		}
		found
	}

	pub fn expected_properties(
		&mut self,
		literal: N,
		names: &Set<&'static str>,
	) -> Vec<(&'static str, &'static [Definition])> {
		let Some(expected) = self.expected_at(literal) else { return Vec::new() };
		let t = self.without_null_or_promise(expected);
		if t.alias().and_then(|alias| alias.symbol()).is_some_and(|symbol| symbol.name() == "Partial") {
			return Vec::new();
		}
		for &member in if t.is_union() { parts_of(t) } else { std::slice::from_ref(&t) } {
			self.note_offers(member);
		}
		let members = self.members_that_fit(literal, t, names);
		members.into_iter().flat_map(|member| self.properties_among(member, names)).collect()
	}

	pub fn is_required_at(&mut self, literal: N, name: &'static str) -> bool {
		let Some(expected) = self.expected_at(literal) else { return false };
		let t = self.without_null_or_promise(expected);
		self.members_that_fit(literal, t, &Set::from_iter([name])).into_iter().any(|member| {
			let property = self.checker.get_property_of_type(member, name);
			property.is_some_and(|property| !property.flags().intersects(SymbolFlags::Optional))
		})
	}

	pub(super) fn expected_among(&mut self, value: N, wanted: &Set<Key>) -> Option<T> {
		let expected = self.expected_at(value)?;
		self.workspace_types_in(expected).iter().any(|key| wanted.contains(key)).then_some(expected)
	}

	pub fn types_expected_at(&mut self, value: N, wanted: &Set<Key>) -> &'static [Key] {
		match self.expected_among(value, wanted) {
			Some(expected) => self.workspace_types_in(expected),
			None => &[],
		}
	}

	pub fn types_poured(&mut self, value: N, wanted: &Set<Key>) -> Vec<(Key, Key)> {
		let Some(expected) = self.expected_among(value, wanted) else { return Vec::new() };
		let given = self.type_at(value);
		let (given, expected) = (self.workspace_types_in(given), self.workspace_types_in(expected));
		let others = expected.iter().filter(|key| wanted.contains(key) && !given.contains(key));
		others.flat_map(|&to| given.iter().map(move |&from| (from, to))).collect()
	}

	pub fn types_filled_unchecked(&mut self, value: N, target: N, wanted: &Set<Key>) -> &'static [Key] {
		let actual = self.type_at(value);
		let is_loose = self.is_unchecked(actual);
		if !is_loose && !self.holds_nothing(actual) {
			return &[];
		}
		let Some(expected) = self.expected_among(target, wanted) else { return &[] };
		let is_same = value == target && actual == expected;
		let is_lost = !is_same && (is_loose || self.takes_any_name(expected));
		if is_lost { self.workspace_types_in(expected) } else { &[] }
	}
}
