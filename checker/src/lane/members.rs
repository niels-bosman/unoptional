use super::{Lane, T, parts_of};
use crate::facts::Set;
use crate::syntax::N;

impl Lane {
	fn offers(&mut self, t: T, names: &Set<&'static str>) -> bool {
		self.checker.get_properties_of_type(t).iter().any(|property| names.contains(property.name()))
	}

	pub(super) fn members_that_fit(&mut self, literal: N, expected: T, names: &Set<&'static str>) -> Vec<T> {
		if !expected.is_union() {
			return vec![expected];
		}
		let members: Vec<T> = parts_of(expected).iter().copied().filter(|&member| self.offers(member, names)).collect();
		if members.is_empty() {
			return members;
		}
		let actual = self.type_at(literal);
		let fitting: Vec<T> = members
			.iter()
			.copied()
			.filter(|&member| self.checker.is_type_assignable_to_exported(actual, member))
			.collect();
		let is_mistyped = !self.checker.is_type_assignable_to_exported(actual, expected);
		if fitting.is_empty() && is_mistyped { members } else { fitting }
	}
}
