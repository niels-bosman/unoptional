use tsrs_ast::{Kind, SymbolFlags};
use tsrs_checker::{Signature, TypeFlags};
use tsrs_core::P;

use super::loopholes::is_unknown;
use super::{Definition, Lane, Proof, T, members_of, parts_of};
use crate::facts::{Key, Set};
use crate::syntax::{N, is, is_put_on_window, layers_of, name_of, outermost_layer};

fn is_spare_in(choice: N, value: N) -> bool {
	is(choice, Kind::BinaryExpression) && {
		let choice = choice.as_binary_expression();
		matches!(choice.operator_token.kind(), Kind::QuestionQuestionToken | Kind::BarBarToken)
			&& choice.right.get() == value
	}
}

pub(super) fn is_partial(t: T) -> bool {
	t.alias().and_then(|alias| alias.symbol()).is_some_and(|symbol| symbol.name() == "Partial")
}

impl Lane {
	pub(super) fn signatures_in(&mut self, t: T, found: &mut Vec<P<Signature>>) {
		if t.flags().intersects(TypeFlags::Object) {
			found.extend(self.call_signatures(t));
		}
		for &part in parts_of(t) {
			self.signatures_in(part, found);
		}
	}

	fn gives_unchecked(&mut self, caller: P<Signature>, own: &[P<Signature>], at: usize) -> bool {
		let given = self.checker.get_type_at_position_exported(caller, at);
		let taking = own.iter().filter(|own| at < own.parameters().len() || own.has_rest_parameter());
		let asked: Vec<T> = taking.map(|&own| self.checker.get_type_at_position_exported(own, at)).collect();
		let is_taken = own.is_empty() || !asked.is_empty();
		let is_as_asked = !is_unknown(given) && asked.contains(&given);
		let fits_any = given.flags().intersects(TypeFlags::Never) && !caller.has_rest_parameter();
		is_taken && !is_as_asked && (fits_any || self.is_unchecked(given))
	}

	pub fn is_called_unchecked(&mut self, node: N, places: &[usize]) -> Option<bool> {
		if is_put_on_window(node) || self.is_given_something_invented(node) {
			return Some(true);
		}
		let expected = self.expected_at(node)?;
		if expected.flags().intersects(TypeFlags::TypeParameter) {
			return Some(false);
		}
		let own = self.type_at(node);
		let made = self.made_signatures(own);
		let (mut signatures, mut taken) = (Vec::new(), made.to_vec());
		if made.is_empty() {
			self.signatures_in(own, &mut taken);
			self.signatures_in(expected, &mut signatures);
		} else {
			for &part in members_of(&expected) {
				signatures.extend(self.made_signatures(part));
			}
		}
		Some(
			signatures.is_empty()
				|| !self.types_loosened(&taken, &signatures).is_empty()
				|| signatures.into_iter().any(|caller| {
					let given = 0..caller.parameters().len();
					if places.is_empty() {
						return given.into_iter().any(|at| self.gives_unchecked(caller, &taken, at));
					}
					let is_given = |at: usize| given.contains(&at) || caller.has_rest_parameter();
					places.iter().any(|&at| is_given(at) && self.gives_unchecked(caller, &taken, at))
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
			for &member in members_of(&t) {
				self.note_offers(member);
				found.extend(self.properties_among(member, names));
			}
		}
		found
	}

	fn names_emptied_in(&mut self, literal: N, names: &Set<&'static str>) -> Set<&'static str> {
		let emptied = literal.properties().iter().filter(|property| {
			let value = match property.kind() {
				Kind::PropertyAssignment => property.initializer(),
				Kind::ShorthandPropertyAssignment => property.name(),
				_ => None,
			};
			value.is_some_and(|value| !self.is_present_at(value, Proof::OF_TYPES))
		});
		emptied.filter_map(|&property| names.get(name_of(property)).copied()).collect()
	}

	fn asked_of(&mut self, literal: N) -> Option<T> {
		let outermost = outermost_layer(literal);
		let choice = outermost.parent().filter(|&around| is_spare_in(around, outermost));
		choice.and_then(|choice| self.asked_of(choice)).or_else(|| self.expected_at(literal))
	}

	pub fn expected_properties(
		&mut self,
		literal: N,
		names: &Set<&'static str>,
	) -> Vec<(&'static str, &'static [Definition])> {
		let Some(expected) = self.asked_of(literal) else { return Vec::new() };
		let t = self.without_null_or_promise(expected);
		for &member in members_of(&t) {
			self.note_offers(member);
		}
		let is_partial = is_partial(t);
		let emptied = if is_partial { self.names_emptied_in(literal, names) } else { Set::default() };
		if is_partial && emptied.is_empty() {
			return Vec::new();
		}
		let names = if is_partial { &emptied } else { names };
		let members = self.members_that_fit(literal, t, names);
		members.into_iter().flat_map(|member| self.properties_among(member, names)).collect()
	}

	pub fn is_required_at(&mut self, literal: N, name: &'static str) -> bool {
		let Some(expected) = self.asked_of(literal) else { return false };
		let t = self.without_null_or_promise(expected);
		self.members_that_fit(literal, t, &Set::from_iter([name])).into_iter().any(|member| {
			let property = self.checker.get_property_of_type(member, name);
			property.is_some_and(|property| !property.flags().intersects(SymbolFlags::Optional))
		})
	}

	pub(super) fn expected_among(&mut self, value: N, wanted: &Set<Key>) -> Option<T> {
		let expected = self.expected_at(value)?;
		self.names_any_of(expected, wanted).then_some(expected)
	}

	fn names_any_of(&mut self, t: T, wanted: &Set<Key>) -> bool {
		self.workspace_types_in(t).iter().any(|key| wanted.contains(key))
	}

	pub fn types_expected_at(&mut self, value: N, wanted: &Set<Key>) -> &'static [Key] {
		match self.expected_among(value, wanted) {
			Some(expected) => self.workspace_types_in(expected),
			None => &[],
		}
	}

	pub fn types_filled_unchecked(&mut self, value: N, target: N, wanted: &Set<Key>) -> &'static [Key] {
		let actual = self.type_at(value);
		let is_loose = self.is_unchecked(actual);
		if !is_loose && !self.holds_nothing(actual) {
			return &[];
		}
		let expected = self.expected_among(target, wanted);
		let expected = expected.or_else(|| self.bound_for(target).filter(|&bound| self.names_any_of(bound, wanted)));
		let Some(expected) = expected else { return &[] };
		let is_same = value == target && actual == expected;
		let is_lost = !is_same && (is_loose || self.takes_any_name(expected));
		if is_lost { self.workspace_types_in(expected) } else { &[] }
	}
}
