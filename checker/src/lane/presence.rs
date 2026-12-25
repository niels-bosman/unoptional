use tsrs_ast::{Kind, SymbolFlags};
use tsrs_checker::TypeFlags;

use super::loopholes::is_filled_unchecked;
use super::{Lane, T, is_any};
use crate::syntax::*;

impl Lane {
	fn compute_presence(&mut self, t: T) -> bool {
		let flags = t.flags();
		let never = TypeFlags::Any | TypeFlags::Unknown | TypeFlags::Undefined | TypeFlags::Void | TypeFlags::Never;
		if flags.intersects(never) {
			return false;
		}
		if t.is_union() {
			return t.types().iter().all(|&part| self.is_present(part));
		}
		if t.is_intersection() {
			return t.types().iter().any(|&part| self.is_present(part));
		}
		let generic =
			TypeFlags::TypeParameter | TypeFlags::IndexedAccess | TypeFlags::Conditional | TypeFlags::Substitution;
		if flags.intersects(generic) {
			let limit = self.checker.get_base_constraint_of_type(t);
			return limit.is_some_and(|limit| limit != t && self.is_present(limit));
		}
		true
	}

	pub(super) fn is_present(&mut self, t: T) -> bool {
		if let Some(&known) = self.present.get(&t) {
			return known;
		}
		self.present.insert(t, true);
		let answer = self.compute_presence(t);
		self.present.insert(t, answer);
		answer
	}

	pub(super) fn is_present_at(&mut self, value: N) -> bool {
		let t = self.type_at(value);
		self.is_present(t)
	}

	pub fn is_needless_spare(&mut self, spare: N, choice: N) -> bool {
		let choice = choice.as_binary_expression();
		matches!(choice.operator_token.kind(), Kind::QuestionQuestionToken | Kind::BarBarToken)
			&& choice.right.get() == spare
			&& self.is_present_at(choice.left)
	}

	pub fn may_hold(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		is_any(t)
			|| self.checker.get_properties_of_type(t).iter().any(|property| property.name() == name)
			|| self.may_unset_by_name(t)
	}

	pub fn surely_holds(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		let Some(property) = self.checker.get_property_of_type(t, name) else { return false };
		if property.flags().intersects(SymbolFlags::Optional) || is_filled_unchecked(property) {
			return false;
		}
		let t = self.checker.get_type_of_symbol(property);
		self.is_present(t)
	}
}
