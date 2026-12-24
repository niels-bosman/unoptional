use tsrs_ast::{CheckFlags, Kind};

use super::{Definition, Lane, T};
use crate::syntax::*;

impl Lane {
	fn definitions_declared(&mut self, t: T, name: &str) -> &'static [Definition] {
		let property = self.checker.get_property_of_type(t, name);
		let own = property.filter(|own| !own.check_flags().intersects(CheckFlags::Mapped | CheckFlags::Synthetic));
		own.map_or(&[], |own| self.definitions_of_symbol(own))
	}

	pub fn definitions_held(&mut self, holder: N, name: &str) -> &'static [Definition] {
		let t = self.type_at(holder);
		self.definitions_declared(t, name)
	}

	pub fn definitions_copied(&mut self, value: N) -> &'static [Definition] {
		if is_property_access(value) && value.question_dot_token().is_none() {
			return self.definitions_held(callee_of(value), name_of(value));
		}
		if !is(value, Kind::Identifier) {
			return &[];
		}
		match self.definitions_at(value) {
			[only] if is(only.node, Kind::BindingElement) => self.definitions_unpacked(only.node),
			found => found,
		}
	}

	fn definitions_unpacked(&mut self, element: N) -> &'static [Definition] {
		let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern));
		let Some(holder) = pattern.and_then(|pattern| pattern.parent()) else { return &[] };
		let source = if is(holder, Kind::VariableDeclaration) { holder.initializer() } else { Some(holder) };
		source.map_or(&[], |source| self.definitions_held(source, text_of(element.property_name().or(element.name()))))
	}
}
