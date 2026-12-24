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
		let fits = |&member: &T| self.checker.is_type_assignable_to_exported(actual, member);
		let (fitting, others): (Vec<T>, Vec<T>) = parts_of(expected).iter().copied().partition(fits);
		if others.len() == parts_of(expected).len() {
			return members;
		}
		fitting.into_iter().filter(|member| members.contains(member)).collect()
	}
}
