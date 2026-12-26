use tsrs_ast::{CheckFlags, Kind};

use super::{Definition, Lane};
use crate::syntax::*;

const REMADE: CheckFlags = CheckFlags::Mapped.union(CheckFlags::Synthetic);

impl Lane {
	fn definitions_in(&mut self, holder: N, name: &str, left_out: CheckFlags) -> &'static [Definition] {
		let t = self.type_at(holder);
		let t = self.checker.get_non_nullable_type(t);
		let property = self.checker.get_property_of_type(t, name);
		let own = property.filter(|own| !own.check_flags().intersects(left_out));
		own.map_or(&[], |own| self.definitions_of_symbol(own))
	}

	fn definitions_unpacked(&mut self, element: N, left_out: CheckFlags) -> &'static [Definition] {
		let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern));
		let Some(holder) = pattern.and_then(|pattern| pattern.parent()) else { return &[] };
		let source = if is(holder, Kind::VariableDeclaration) { holder.initializer() } else { Some(holder) };
		let name = text_of(element.property_name().or(element.name()));
		source.map_or(&[], |source| self.definitions_in(source, name, left_out))
	}

	fn definitions_of_value(&mut self, value: N, left_out: CheckFlags) -> &'static [Definition] {
		if is_property_access(value) {
			return self.definitions_in(callee_of(value), name_of(value), left_out);
		}
		if !is(value, Kind::Identifier) {
			return &[];
		}
		match self.definitions_at(value) {
			[only] if is(only.node, Kind::BindingElement) => self.definitions_unpacked(only.node, left_out),
			found => found,
		}
	}

	pub fn definitions_held(&mut self, holder: N, name: &str) -> &'static [Definition] {
		self.definitions_in(holder, name, REMADE)
	}

	pub fn definitions_copied(&mut self, value: N) -> &'static [Definition] {
		let may_be_skipped = is_property_access(value) && value.question_dot_token().is_some();
		if may_be_skipped { &[] } else { self.definitions_of_value(value, REMADE) }
	}

	pub fn definitions_spread(&mut self, holder: N, name: &str) -> &'static [Definition] {
		self.definitions_in(holder, name, CheckFlags::None)
	}

	pub(super) fn definitions_read(&mut self, value: N) -> &'static [Definition] {
		self.definitions_of_value(value, CheckFlags::None)
	}
}
