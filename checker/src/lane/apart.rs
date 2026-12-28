use tsrs_ast::SymbolFlags;
use tsrs_checker::{Signature, TypeFlags};
use tsrs_core::P;

use super::packages::is_built_in;
use super::{Lane, Proof, SEARCH_DEPTH, T, is_any, members_of};
use crate::facts::Key;
use crate::syntax::{N, is_optional};

pub(super) fn is_primitive(t: T) -> bool {
	if t.is_union() {
		t.alias().is_none() && t.types().iter().all(|&part| is_primitive(part))
	} else {
		t.flags().intersects(TypeFlags::Primitive)
	}
}

impl Lane {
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

	pub(super) fn types_between(&mut self, actual: T, expected: T, found: &mut Vec<Key>) {
		let mut callers = Vec::new();
		self.signatures_in(expected, &mut callers);
		self.types_used_unchecked(actual, &callers, found);
		self.types_returned_unchecked(actual, &callers, found);
		let mut taken = Vec::new();
		self.signatures_in(actual, &mut taken);
		found.extend(self.types_loosened(&taken, &callers));
	}

	pub fn types_given_unchecked(&mut self, value: N, target: N) -> &'static [Key] {
		let actual = self.type_at(value);
		if is_primitive(actual) {
			return &[];
		}
		self.expected_at(target).map_or(&[], |expected| self.types_apart(actual, expected, SEARCH_DEPTH))
	}

	fn types_apart(&mut self, actual: T, expected: T, depth: usize) -> &'static [Key] {
		if is_any(actual) {
			return self.workspace_types_in(expected);
		}
		if let Some(known) = self.apart[depth].get(&(actual, expected)) {
			return known;
		}
		let mut found = Vec::new();
		self.collect_apart(actual, expected, depth, &mut found);
		found.sort_unstable();
		found.dedup();
		let found: &'static [Key] = found.leak();
		self.apart[depth].insert((actual, expected), found);
		found
	}

	fn may_empty_field(&mut self, holder: T, name: &str) -> bool {
		self.checker.get_property_of_type(holder, name).is_some_and(|field| {
			let held = self.checker.get_type_of_symbol(field);
			!field.flags().intersects(SymbolFlags::Optional) && !self.is_present(held, Proof::OF_TYPES)
		})
	}

	fn collect_emptied(&mut self, actual: T, expected: T, found: &mut Vec<Key>) {
		for taker in members_of(&expected).iter().filter(|taker| taker.flags().intersects(TypeFlags::Object)) {
			let fields = self.checker.get_properties_of_type(*taker).iter();
			for field in fields.filter(|field| field.flags().intersects(SymbolFlags::Optional)) {
				let required = self.definitions_of_symbol(*field).iter().filter(|field| !is_optional(field.node));
				let mut required = required.map(|field| field.key).peekable();
				if required.peek().is_some()
					&& members_of(&actual).iter().any(|&given| self.may_empty_field(given, field.name()))
				{
					found.extend(required);
				}
			}
		}
	}

	fn collect_apart(&mut self, actual: T, expected: T, depth: usize, found: &mut Vec<Key>) {
		self.types_between(actual, expected, found);
		if actual == expected || depth == 0 {
			return;
		}
		let expected = self.without_null_or_promise(expected);
		self.collect_emptied(actual, expected, found);
		let (mut signatures, mut callers) = (Vec::new(), Vec::new());
		self.signatures_in(actual, &mut signatures);
		self.signatures_in(expected, &mut callers);
		for (signature, caller) in signatures.into_iter().zip(callers) {
			let own = self.checker.get_return_type_of_signature(signature);
			let wanted = self.checker.get_return_type_of_signature(caller);
			found.extend(self.types_apart(own, wanted, depth - 1));
		}
		for (own, wanted) in self.arguments_of(actual).into_iter().zip(self.arguments_of(expected)) {
			found.extend(self.types_apart(own, wanted, depth - 1));
		}
		if expected.symbol().is_some_and(is_built_in) {
			return;
		}
		for &wanted in self.checker.get_properties_of_type(expected) {
			let own = self.checker.get_property_of_type(actual, wanted.name());
			if let Some(own) = own.filter(|_| !self.definitions_of_symbol(wanted).is_empty()) {
				let (own, wanted) = (self.checker.get_type_of_symbol(own), self.checker.get_type_of_symbol(wanted));
				found.extend(self.types_apart(own, wanted, depth - 1));
			}
		}
	}
}
