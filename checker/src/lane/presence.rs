use tsrs_ast::SymbolFlags;
use tsrs_checker::TypeFlags;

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

	fn is_present(&mut self, t: T) -> bool {
		if let Some(&known) = self.present.get(&t) {
			return known;
		}
		self.present.insert(t, true);
		let answer = self.compute_presence(t);
		self.present.insert(t, answer);
		answer
	}

	pub fn is_possibly_absent(&mut self, value: N) -> bool {
		let t = self.type_at(value);
		if !self.is_present(t) {
			return true;
		}
		if let Some(inner) = layers_of(value).nth(1) {
			return self.is_possibly_absent(inner);
		}
		branches_of(value).into_iter().any(|branch| {
			let t = self.type_at(branch);
			self.is_present(t) && self.is_possibly_absent(branch)
		})
	}

	pub fn may_hold(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		is_any(t) || self.checker.get_properties_of_type(t).iter().any(|property| property.name() == name)
	}

	pub fn surely_holds(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		let Some(property) = self.checker.get_property_of_type(t, name) else { return false };
		if property.flags().intersects(SymbolFlags::Optional) {
			return false;
		}
		let t = self.checker.get_type_of_symbol(property);
		self.is_present(t)
	}
}
