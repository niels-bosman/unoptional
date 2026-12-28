use tsrs_ast::{Kind, Symbol, SymbolFlags};
use tsrs_checker::{LiteralValue, Signature, TypeFlags};
use tsrs_core::P;

use super::later::scope_of;
use super::{Lane, Proof, T, members_of};
use crate::facts::{Key, Set};
use crate::syntax::*;

const FILLS: [&str; 6] = ["add", "fill", "push", "set", "splice", "unshift"];

fn computed_key(property: N) -> Option<N> {
	let key = Some(property).filter(|&property| is(property, Kind::PropertyAssignment)).and_then(|one| one.name());
	key.filter(|&key| is(key, Kind::ComputedPropertyName)).and_then(|key| key.expression())
}

pub fn arrives_unnamed(property: N) -> bool {
	is(property, Kind::SpreadAssignment) || computed_key(property).is_some()
}

fn changes(node: N, name: &str) -> bool {
	let is_part = |target: N| {
		let access = layers_of(target).last().unwrap_or(target);
		matches!(access.kind(), Kind::PropertyAccessExpression | Kind::ElementAccessExpression)
			&& text_of(Some(callee_of(access))) == name
	};
	match node.kind() {
		Kind::DeleteExpression => node.expression().is_some_and(is_part),
		Kind::BinaryExpression => {
			let binary = node.as_binary_expression();
			is(binary.operator_token, Kind::EqualsToken) && is_part(binary.left)
		}
		Kind::CallExpression => {
			let callee = callee_of(node);
			(FILLS.contains(&callee_name(callee)) && is_part(callee))
				|| (callee_name(callee) == "assign"
					&& node.arguments().first().is_some_and(|&target| text_of(Some(target)) == name))
		}
		_ => false,
	}
}

impl Lane {
	pub(super) fn values_of_any_name(&mut self, t: T) -> Vec<T> {
		let infos = members_of(&t).iter().flat_map(|&part| self.checker.get_index_infos_of_type_exported(part));
		infos.map(|info| info.value_type()).collect()
	}

	pub(super) fn may_empty_by_name(&mut self, holder: T, proof: Proof) -> bool {
		self.values_of_any_name(holder).into_iter().any(|value| !self.is_present(value, proof))
	}

	pub fn may_empty(&mut self, property: N, proof: Proof) -> bool {
		if computed_key(property).is_some() {
			return property.initializer().is_some_and(|value| self.is_possibly_absent(value, proof));
		}
		let spread = property.expression().map(|spread| self.type_at(spread));
		spread.is_some_and(|spread| self.may_empty_by_name(spread, proof))
	}

	pub fn may_be_named(&mut self, property: N, name: &str) -> bool {
		let Some(key) = computed_key(property) else { return true };
		let t = self.type_at(key);
		let t = self.checker.get_base_constraint_of_type(t).unwrap_or(t);
		members_of(&t).iter().any(|part| {
			!part.is_string_literal()
				|| matches!(part.as_literal_type().value(), Some(LiteralValue::String(text)) if text == name)
		})
	}

	pub fn types_forgotten(&mut self, value: N, wanted: &Set<Key>) -> Vec<Key> {
		let literal = if is(value, Kind::Identifier) { self.step_back(value) } else { Some(value) };
		let is_mixed = |literal: &N| {
			is(*literal, Kind::ObjectLiteralExpression)
				&& literal.properties().iter().any(|&property| arrives_unnamed(property))
		};
		let Some(literal) = literal.filter(is_mixed) else { return Vec::new() };
		let own = self.type_at(literal);
		if !self.values_of_any_name(own).is_empty() {
			return Vec::new();
		}
		let Some(expected) = self.expected_among(value, wanted) else { return Vec::new() };
		let kept = self.values_of_any_name(expected);
		let is_checked = literal.properties().iter().filter(|&&property| arrives_unnamed(property)).all(|&property| {
			let given = if computed_key(property).is_some() { property.initializer() } else { property.expression() };
			let given =
				given.filter(|&given| !is(given, Kind::ObjectLiteralExpression)).map(|given| self.type_at(given));
			let given = match given {
				Some(given) if computed_key(property).is_none() => self.values_of_any_name(given),
				given => given.into_iter().collect(),
			};
			given.iter().all(|given| kept.contains(given))
		});
		if is_checked {
			Vec::new()
		} else {
			kept.into_iter().flat_map(|t| self.workspace_types_in(t)).copied().collect()
		}
	}

	pub(super) fn takes_any_name(&mut self, t: T) -> bool {
		!self.values_of_any_name(t).is_empty()
	}

	pub(super) fn holds_nothing(&mut self, t: T) -> bool {
		t.flags().intersects(TypeFlags::Object)
			&& self.checker.get_properties_of_type(t).is_empty()
			&& self.call_signatures(t).is_empty()
			&& !self.takes_any_name(t)
	}

	fn types_beyond(&mut self, own: T, allowed: T) -> Vec<Key> {
		let allowed = self.workspace_types_in(allowed);
		self.workspace_types_in(own).iter().copied().filter(|key| !allowed.contains(key)).collect()
	}

	fn may_be_empty(&mut self, field: P<Symbol>) -> bool {
		let held = self.checker.get_type_of_symbol(field);
		field.flags().intersects(SymbolFlags::Optional) || !self.is_present(held, Proof::OF_TYPES)
	}

	fn fields_loosened(&mut self, own: T, allowed: T) -> Vec<Key> {
		let mut found = Vec::new();
		for &field in self.checker.get_properties_of_type(allowed) {
			let kept = self.checker.get_property_of_type(own, field.name());
			if let Some(kept) = kept.filter(|&kept| self.may_be_empty(field) && !self.may_be_empty(kept)) {
				found.extend(self.definitions_of_symbol(kept).iter().map(|definition| definition.key));
			}
		}
		found
	}

	pub(super) fn types_loosened(&mut self, actual: &[P<Signature>], callers: &[P<Signature>]) -> Vec<Key> {
		let is_method = |caller: &&P<Signature>| {
			let declaration = caller.declaration();
			declaration.is_some_and(|node| matches!(node.kind(), Kind::MethodSignature | Kind::MethodDeclaration))
		};
		let mut found = Vec::new();
		for &caller in callers.iter().filter(is_method) {
			for &signature in actual {
				for at in 0..signature.parameters().len().min(caller.parameters().len()) {
					let own = self.checker.get_type_at_position_exported(signature, at);
					let given = self.checker.get_type_at_position_exported(caller, at);
					if own != given {
						found.extend(self.types_beyond(own, given));
					}
				}
			}
		}
		found
	}

	fn changes_what_it_gets(&mut self, signature: P<Signature>, at: usize) -> bool {
		let Some(function) = signature.declaration().filter(|function| function.body().is_some()) else { return false };
		*self.changing.entry((function, at)).or_insert_with(|| {
			let name = function.parameters().get(at).map_or("", |&parameter| name_of(parameter));
			!name.is_empty() && contains(function, &|node| changes(node, name))
		})
	}

	fn renamed_by_call(&mut self, value: N, call: N) -> Option<(N, N, T)> {
		let at = call.arguments().iter().position(|&argument| argument == value)?;
		let offered = self.signatures_offered(call);
		if !offered.is_empty() && !offered.iter().any(|signature| self.changes_what_it_gets(*signature, at)) {
			return None;
		}
		let signature = self.signature_of(call);
		let function = signature.declaration().filter(|function| function.body().is_some())?;
		let parameter = *function.parameters().get(at)?;
		let declared = self.type_at(parameter);
		let taken = if declared.flags().intersects(TypeFlags::TypeParameter) {
			self.checker.get_base_constraint_of_type(declared).unwrap_or(declared)
		} else {
			self.checker.get_type_at_position_exported(signature, at)
		};
		Some((function, parameter, taken))
	}

	pub fn types_changed_under_another_name(&mut self, value: N) -> Vec<Key> {
		let renamed = match value.parent() {
			Some(call) if is_call(call) => self.renamed_by_call(value, call),
			_ => variable_holding(value)
				.and_then(|variable| Some((scope_of(variable)?, variable, self.type_at(variable)))),
		};
		let Some((scope, renamed, taken)) = renamed else { return Vec::new() };
		let (actual, name) = (self.type_at(value), name_of(renamed));
		if actual == taken || name.is_empty() || !contains(scope, &|node| changes(node, name)) {
			return Vec::new();
		}
		let mut found = self.types_beyond(actual, taken);
		found.extend(self.fields_loosened(actual, taken));
		found
	}
}
