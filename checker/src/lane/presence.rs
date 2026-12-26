use tsrs_ast::{Kind, SymbolFlags};
use tsrs_checker::TypeFlags;

use super::loopholes::is_filled_unchecked;
use super::{Lane, Proof, T, is_any, parts_of};
use crate::syntax::*;

const GENERIC: TypeFlags = TypeFlags::TypeParameter
	.union(TypeFlags::IndexedAccess)
	.union(TypeFlags::Conditional)
	.union(TypeFlags::Substitution);

impl Lane {
	fn compute_presence(&mut self, t: T, proof: Proof) -> bool {
		let flags = t.flags();
		if flags.intersects(TypeFlags::Any | TypeFlags::Unknown | TypeFlags::Never | proof.empties()) {
			return false;
		}
		if t.is_union() {
			return t.types().iter().all(|&part| self.is_present(part, proof));
		}
		if t.is_intersection() {
			return t.types().iter().any(|&part| self.is_present(part, proof));
		}
		if flags.intersects(GENERIC) {
			let limit = self.checker.get_base_constraint_of_type(t);
			return limit.is_some_and(|limit| limit != t && self.is_present(limit, proof));
		}
		true
	}

	pub(super) fn is_present(&mut self, t: T, proof: Proof) -> bool {
		let asked = (t, proof.empties());
		if let Some(&known) = self.present.get(&asked) {
			return known;
		}
		self.present.insert(asked, true);
		let answer = self.compute_presence(t, proof);
		self.present.insert(asked, answer);
		answer
	}

	pub(super) fn is_told(&mut self, t: T, proof: Proof) -> bool {
		if t.is_union() {
			return t.types().iter().all(|&part| self.is_told(part, proof));
		}
		t.flags().intersects(GENERIC) || self.is_present(t, proof)
	}

	pub(super) fn is_told_at(&mut self, value: N, proof: Proof) -> bool {
		let t = self.type_at(value);
		self.is_told(t, proof)
	}

	pub(super) fn is_left_to_callers(&mut self, declaration: N, proof: Proof) -> bool {
		declaration.symbol().is_some_and(|symbol| {
			let declared = self.checker.get_type_of_symbol(symbol);
			self.is_told(declared, proof) && !self.is_present(declared, proof)
		})
	}

	pub fn is_present_at(&mut self, value: N, proof: Proof) -> bool {
		let t = self.type_at(value);
		self.is_present(t, proof)
	}

	pub fn is_part_of(&mut self, claimed: N, asked: N, has_check: bool) -> bool {
		let (claimed, given) = (self.type_at(claimed), self.type_at(asked));
		let given = self.checker.get_non_nullable_type(given);
		if is_any(given) || is_any(claimed) {
			return false;
		}
		let whole = |t: T| if t.is_union() { parts_of(t).to_vec() } else { vec![t] };
		let parts = whole(given);
		claimed == given
			|| (claimed.is_intersection() && parts_of(claimed).contains(&given) && has_check)
			|| (has_check && whole(claimed).iter().all(|part| parts.contains(part)))
	}

	pub fn is_needless_spare(&mut self, spare: N, choice: N) -> bool {
		let choice = choice.as_binary_expression();
		matches!(choice.operator_token.kind(), Kind::QuestionQuestionToken | Kind::BarBarToken)
			&& choice.right.get() == spare
			&& self.is_present_at(choice.left, Proof::OF_TYPES)
	}

	pub fn may_hold(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		is_any(t)
			|| self.checker.get_properties_of_type(t).iter().any(|property| property.name() == name)
			|| self.may_empty_by_name(t, Proof::OF_TYPES)
	}

	pub fn surely_holds(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		let Some(property) = self.checker.get_property_of_type(t, name) else { return false };
		if property.flags().intersects(SymbolFlags::Optional) || is_filled_unchecked(property) {
			return false;
		}
		let t = self.checker.get_type_of_symbol(property);
		self.is_present(t, Proof::OF_TYPES)
	}

	fn never_holds_null(&mut self, t: T, name: &str) -> bool {
		let parts = parts_of(t);
		if !parts.is_empty() {
			return parts.iter().all(|&part| self.never_holds_null(part, name));
		}
		if let Some(property) = self.checker.get_property_of_type(t, name) {
			let held = self.checker.get_type_of_symbol(property);
			return !is_filled_unchecked(property) && self.is_present(held, Proof::AGAINST_NULL);
		}
		!t.flags().intersects(TypeFlags::Any | TypeFlags::Unknown | GENERIC)
			&& !self.may_empty_by_name(t, Proof::AGAINST_NULL)
	}

	pub fn may_hold_null(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		!self.never_holds_null(t, name)
	}
}
