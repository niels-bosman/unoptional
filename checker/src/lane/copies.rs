use tsrs_ast::{CheckFlags, Kind, Symbol, get_class_extends_heritage_element, is_assignment_target};
use tsrs_checker::{LiteralValue, TypeFlags};
use tsrs_core::P;
use tsrs_core::jsnum::Number;

use super::later::{assigned_later, taken_later};
use super::origins::may_change;
use super::{Definition, Lane, Proof, T};
use crate::syntax::*;

const REMADE: CheckFlags = CheckFlags::Mapped.union(CheckFlags::Synthetic);

fn unpacked_from(element: N) -> Option<(N, &'static str)> {
	let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern))?;
	let holder = pattern.parent()?;
	let source = if is(holder, Kind::VariableDeclaration) { holder.initializer().unwrap_or(pattern) } else { holder };
	Some((source, text_of(element.property_name().or(element.name()))))
}

fn is_truthy(t: T) -> bool {
	let flags = t.flags();
	if flags.intersects(TypeFlags::UnionOrIntersection) {
		return t.types().iter().all(|&part| is_truthy(part));
	}
	if flags.intersects(TypeFlags::Literal) {
		return match t.as_literal_type().value() {
			Some(LiteralValue::String(text)) => !text.is_empty(),
			Some(LiteralValue::Number(Number(number))) => number != 0.0 && !number.is_nan(),
			Some(LiteralValue::Boolean(is_true)) => is_true,
			_ => false,
		};
	}
	flags.intersects(TypeFlags::Object | TypeFlags::NonPrimitive | TypeFlags::ESSymbolLike)
}

fn may_be_set_again(field: N) -> bool {
	let is_set = |node: N| is_property_access(node) && name_of(node) == name_of(field) && is_assignment_target(node);
	let class = field.parent().and_then(|constructor| constructor.parent());
	!has_modifier(field, Kind::ReadonlyKeyword)
		&& (!is_hidden(field) || class.is_none_or(|class| contains(class, &is_set)))
		|| class.is_none_or(|class| get_class_extends_heritage_element(class).is_some())
}

impl Lane {
	fn property_in(&mut self, holder: N, name: &str) -> Option<P<Symbol>> {
		let t = self.type_at(holder);
		let t = self.checker.get_non_nullable_type(t);
		self.checker.get_property_of_type(t, name)
	}

	fn definitions_in(&mut self, holder: N, name: &str, left_out: CheckFlags) -> &'static [Definition] {
		let property = self.property_in(holder, name);
		let own = property.filter(|own| !own.check_flags().intersects(left_out));
		own.map_or(&[], |own| self.definitions_of_symbol(own))
	}

	fn definitions_unpacked(&mut self, element: N, left_out: CheckFlags) -> &'static [Definition] {
		unpacked_from(element).map_or(&[], |(source, name)| self.definitions_in(source, name, left_out))
	}

	fn property_unpacked(&mut self, element: N) -> Option<P<Symbol>> {
		unpacked_from(element).and_then(|(source, name)| self.property_in(source, name))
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

	pub fn definitions_checked(&mut self, value: N) -> &'static [Definition] {
		let found = self.definitions_of_value(value, REMADE);
		let is_changed = if is(value, Kind::Identifier) {
			let is_set = |made: N| !assigned_later(made).is_empty() || !taken_later(made).is_empty();
			self.definitions_at(value).iter().any(|made| may_change(made.node) && is_set(made.node))
		} else {
			found.iter().any(|field| is(field.node, Kind::Parameter) && may_be_set_again(field.node))
		};
		if is_changed { &[] } else { found }
	}

	pub fn definitions_defaulted(&mut self, element: N) -> &'static [Definition] {
		self.definitions_unpacked(element, REMADE)
	}

	pub fn is_unpacked_present(&mut self, element: N, proof: Proof) -> bool {
		let property = self.property_unpacked(element);
		property.is_some_and(|property| {
			let held = self.checker.get_type_of_symbol(property);
			self.is_present(held, proof)
		})
	}

	pub fn is_always_truthy(&mut self, value: N) -> bool {
		let name = value.name().filter(|_| is_property_access(value)).unwrap_or(value);
		let Some(declared) = self.symbol_at(name) else { return false };
		let t = self.checker.get_type_of_symbol(declared);
		let zero = self.checker.get_number_literal_type_exported(Number(0.0));
		let falsy = [
			zero,
			self.checker.get_string_literal_type_exported(""),
			self.checker.get_big_int_literal_type_exported(false, "0"),
			self.checker.get_false_type(),
		];
		is_truthy(t) && !falsy.into_iter().any(|falsy| self.checker.is_type_assignable_to_exported(falsy, t))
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
