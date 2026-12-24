use tsrs_ast::Kind;

use super::{Lane, T};
use crate::facts::{Key, Set};
use crate::syntax::*;

fn mentions(root: N, name: &str) -> bool {
	contains(root, &|node| is(node, Kind::Identifier) && node.text() == name)
}

fn invents_its_result(declaration: N) -> bool {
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

	pub fn types_given_unchecked(&mut self, value: N) -> Vec<Key> {
		let Some(expected) = self.expected_at(value) else { return Vec::new() };
		let mut callers = Vec::new();
		self.signatures_in(expected, &mut callers);
		let mut found = Vec::new();
		for caller in callers {
			let mut is_open = Vec::new();
			for at in 0..caller.parameters().len() {
				let t = self.checker.get_type_at_position_exported(caller, at);
				is_open.push(self.is_unchecked(t));
			}
			if !is_open.contains(&true) {
				continue;
			}
			let has_open_rest = caller.has_rest_parameter() && is_open.last() == Some(&true);
			let actual = self.type_at(value);
			for t in self.types_taken_by(actual, &is_open, has_open_rest) {
				found.extend(self.workspace_types_in(t));
			}
		}
		found
	}
}
