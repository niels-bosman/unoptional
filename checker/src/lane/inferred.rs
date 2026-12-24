use tsrs_ast::Kind;
use tsrs_checker::Signature;
use tsrs_core::P;

use super::{Lane, T};
use crate::facts::{Key, Set};
use crate::syntax::*;

fn mentions(root: N, name: &str) -> bool {
	let is_only_part =
		is(root, Kind::TypeReference) && last_name_of(root.as_type_reference_node().type_name).contains("Partial");
	!is_only_part
		&& ((is(root, Kind::Identifier) && root.text() == name)
			|| root.for_each_child(&mut |child| mentions(child, name)))
}

pub(super) fn invents_its_result(declaration: N) -> bool {
	let Some(function) = declaration.function_like_data() else { return false };
	let Some(names) = function.type_parameters.get() else { return false };
	names.nodes().iter().map(|&parameter| name_of(parameter)).any(|name| {
		!declaration.parameters().iter().any(|&parameter| mentions(parameter, name))
			&& declaration.type_node().is_none_or(|result| mentions(result, name))
	})
}

impl Lane {
	pub fn types_invented_by(&mut self, call: N, target: N, wanted: &Set<Key>) -> &'static [Key] {
		let Some(expected) = self.expected_among(target, wanted) else { return &[] };
		let declaration = self.checker.get_resolved_signature_exported(call).declaration();
		if declaration.is_some_and(invents_its_result) { self.workspace_types_in(expected) } else { &[] }
	}

	pub fn types_made_up_by(&mut self, base: N) -> &'static [Key] {
		let made = Some(base).filter(|&base| is(base, Kind::ExpressionWithTypeArguments));
		let Some(call) = made.and_then(|base| base.expression()).filter(|&call| is_call(call)) else { return &[] };
		let declaration = self.checker.get_resolved_signature_exported(call).declaration();
		if declaration.is_some_and(invents_its_result) { self.types_named_at(base) } else { &[] }
	}

	fn types_taken_by(&mut self, function: T, is_open: &[bool], has_open_rest: bool) -> Vec<T> {
		let mut signatures = Vec::new();
		self.signatures_in(function, &mut signatures);
		let mut taken = Vec::new();
		for signature in signatures {
			for at in 0..signature.parameters().len() {
				if is_open.get(at).copied().unwrap_or(has_open_rest) {
					taken.push(self.checker.get_type_at_position_exported(signature, at));
				}
			}
		}
		taken
	}

	fn types_used_unchecked(&mut self, actual: T, callers: &[P<Signature>], found: &mut Vec<Key>) {
		for caller in callers {
			let mut is_open = Vec::new();
			for at in 0..caller.parameters().len() {
				let t = self.checker.get_type_at_position_exported(*caller, at);
				is_open.push(self.is_unchecked(t));
			}
			if !is_open.contains(&true) {
				continue;
			}
			let has_open_rest = caller.has_rest_parameter() && is_open.last() == Some(&true);
			for t in self.types_taken_by(actual, &is_open, has_open_rest) {
				found.extend(self.workspace_types_in(t));
			}
		}
	}

	fn types_returned_unchecked(&mut self, actual: T, callers: &[P<Signature>], found: &mut Vec<Key>) {
		let mut signatures = Vec::new();
		self.signatures_in(actual, &mut signatures);
		for signature in signatures {
			let given = self.checker.get_return_type_of_signature(signature);
			if !self.is_unchecked(given) {
				continue;
			}
			for caller in callers {
				let wanted = self.checker.get_return_type_of_signature(*caller);
				if wanted != given {
					found.extend(self.workspace_types_in(wanted));
				}
			}
		}
	}

	fn types_between(&mut self, actual: T, expected: T, found: &mut Vec<Key>) {
		let mut callers = Vec::new();
		self.signatures_in(expected, &mut callers);
		self.types_used_unchecked(actual, &callers, found);
		self.types_returned_unchecked(actual, &callers, found);
		let mut taken = Vec::new();
		self.signatures_in(actual, &mut taken);
		found.extend(self.types_loosened(&taken, &callers));
	}

	pub fn types_given_unchecked(&mut self, value: N) -> Vec<Key> {
		let mut found = Vec::new();
		if let Some(expected) = self.expected_at(value) {
			let actual = self.type_at(value);
			self.types_between(actual, expected, &mut found);
			if actual != expected && self.is_unchecked(expected) {
				self.types_within(actual, expected, &mut found);
			}
		}
		found
	}

	fn types_within(&mut self, actual: T, expected: T, found: &mut Vec<Key>) {
		for &wanted in self.checker.get_properties_of_type(expected) {
			let own = self.checker.get_property_of_type(actual, wanted.name());
			if let Some(own) = own.filter(|_| !self.definitions_of_symbol(wanted).is_empty()) {
				let (own, wanted) = (self.checker.get_type_of_symbol(own), self.checker.get_type_of_symbol(wanted));
				self.types_between(own, wanted, found);
			}
		}
	}

	pub fn types_of_methods(&mut self, literal: N) -> Vec<Key> {
		let mut found = Vec::new();
		let methods = literal.properties().iter().filter(|&&member| is(member, Kind::MethodDeclaration));
		for &method in methods {
			let Some(expected) = self.expected_at(literal) else { break };
			let wanted = self.checker.get_property_of_type(expected, name_of(method));
			if let Some((own, wanted)) = method.symbol().zip(wanted) {
				let (own, wanted) = (self.checker.get_type_of_symbol(own), self.checker.get_type_of_symbol(wanted));
				self.types_between(own, wanted, &mut found);
			}
		}
		found
	}

	pub fn types_inherited_unchecked(&mut self, class: N, base: N) -> Vec<Key> {
		let mut found = Vec::new();
		let expected = self.type_at(base);
		for member in class
			.members()
			.iter()
			.copied()
			.filter(|&member| is(member, Kind::MethodDeclaration) || member.type_node().is_none())
		{
			let Some(actual) = member.symbol() else { continue };
			let Some(wanted) = self.checker.get_property_of_type(expected, name_of(member)) else { continue };
			let (actual, wanted) = (self.checker.get_type_of_symbol(actual), self.checker.get_type_of_symbol(wanted));
			self.types_between(actual, wanted, &mut found);
		}
		found
	}

	pub fn types_overwritten_unchecked(&mut self, target: N, value: N) -> Vec<Key> {
		let given = self.type_at(value);
		let mut found = Vec::new();
		if self.is_unchecked(given) {
			walk(target, &mut |part| {
				if is(part, Kind::Identifier) {
					found.extend(self.types_named_at(part));
				}
			});
		}
		found
	}

	pub fn types_merged_unchecked(&mut self, target: N, value: N) -> Vec<Key> {
		let given = self.type_at(value);
		if !self.is_unchecked(given) {
			return Vec::new();
		}
		let t = self.type_at(target);
		let properties = self.checker.get_properties_of_type(t);
		let types: Vec<T> = properties.iter().map(|&property| self.checker.get_type_of_symbol(property)).collect();
		types.into_iter().flat_map(|t| self.workspace_types_in(t)).copied().collect()
	}
}
