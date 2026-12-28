use tsrs_ast::Kind;

use super::{Lane, T, parts_of};
use crate::facts::Set;
use crate::syntax::*;

impl Lane {
	pub fn is_open_to_markup(&mut self, member: N) -> bool {
		let extended = member.parent().into_iter().flat_map(bases_of);
		let extended: Vec<N> = extended.filter(|&base| is(base, Kind::ExpressionWithTypeArguments)).collect();
		!is_hidden(member) && extended.into_iter().any(|base| self.may_hold(base, "attachShadow"))
	}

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
