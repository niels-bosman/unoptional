use tsrs_ast::{Symbol, SymbolFlags};
use tsrs_checker::TypeFlags;
use tsrs_core::P;

use super::apart::is_primitive;
use super::expected::is_partial;
use super::loopholes::is_filled_unchecked;
use super::packages::{is_built_in, is_function_of_platform, package_declaring};
use super::{Definition, Lane, Origins, Proof, SEARCH_DEPTH, T, is_any, members_of};
use crate::facts::Set;
use crate::syntax::N;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Filled {
	asked: P<Symbol>,
	given: Option<P<Symbol>>,
	is_in_partial: bool,
}

fn is_object(t: T) -> bool {
	t.flags().intersects(TypeFlags::Object | TypeFlags::Intersection)
}

fn is_left_out(given: Option<P<Symbol>>) -> bool {
	given.is_none_or(|given| given.flags().intersects(SymbolFlags::Optional))
}

fn is_promise(t: T) -> bool {
	t.symbol().is_some_and(|symbol| symbol.name() == "Promise")
}

impl Lane {
	pub fn fields_filled(&mut self, value: N) -> &'static [Filled] {
		let Some(expected) = self.expected_at(value).filter(|&expected| !is_primitive(expected)) else { return &[] };
		let actual = self.type_at(value);
		self.filled_between(actual, expected, SEARCH_DEPTH)
	}

	pub fn definitions_filled(&mut self, field: &Filled) -> &'static [Definition] {
		self.definitions_of_symbol(field.asked)
	}

	pub fn is_filled(&mut self, field: &Filled, proof: Proof) -> Option<bool> {
		let Some(given) = field.given else { return (!proof.against_null).then_some(false) };
		let held = self.checker.get_type_of_symbol(given);
		let may_be_missing = !proof.against_null && given.flags().intersects(SymbolFlags::Optional);
		let is_undeclared = given.declarations().is_empty();
		let is_unsure = is_undeclared || is_filled_unchecked(given) || is_function_of_platform(given);
		let is_given = !may_be_missing && !is_unsure && self.is_present(held, proof);
		(!is_given || !field.is_in_partial).then_some(is_given)
	}

	pub fn is_left_open(&self, field: &Filled) -> bool {
		field.asked.flags().intersects(SymbolFlags::Optional) && is_left_out(field.given)
	}

	pub fn origins_of_filled(&mut self, field: &Filled) -> Origins {
		let Some(given) = field.given else { return Origins::default() };
		Origins {
			definitions: self.definitions_of_symbol(given).to_vec(),
			packages: package_declaring(given).into_iter().collect(),
		}
	}

	fn filled_between(&mut self, actual: T, expected: T, depth: usize) -> &'static [Filled] {
		if actual == expected || depth == 0 || is_any(actual) || is_any(expected) {
			return &[];
		}
		if let Some(known) = self.filled[depth].get(&(actual, expected)) {
			return known;
		}
		let mut found = Set::default();
		let (given, asked) = (self.without_null_or_promise(actual), self.without_null_or_promise(expected));
		for &own in members_of(&given).iter().filter(|own| is_object(**own)) {
			for wanted in self.takers_of(own, asked) {
				self.collect_filled(own, wanted, depth, &mut found);
			}
		}
		let found: &'static [Filled] = found.into_iter().collect::<Vec<_>>().leak();
		self.filled[depth].insert((actual, expected), found);
		found
	}

	fn values_inside(&mut self, t: T) -> Vec<T> {
		if is_promise(t) { self.arguments_of(t) } else { self.values_of_any_name(t) }
	}

	fn takers_of(&mut self, own: T, asked: T) -> Vec<T> {
		let objects: Vec<T> = members_of(&asked).iter().copied().filter(|&member| is_object(member)).collect();
		if objects.len() < 2 {
			return objects;
		}
		objects.into_iter().filter(|&member| self.checker.is_type_assignable_to_exported(own, member)).collect()
	}

	fn filled_by_calls(&mut self, own: T, wanted: T, depth: usize) -> Vec<Filled> {
		let (&[own], &[wanted]) = (self.call_signatures(own), self.call_signatures(wanted)) else { return Vec::new() };
		let returned = self.checker.get_return_type_of_signature(own);
		let used = self.checker.get_return_type_of_signature(wanted);
		let mut found = self.filled_between(returned, used, depth - 1).to_vec();
		for at in 0..own.parameters().len().min(wanted.parameters().len()) {
			let passed = self.checker.get_type_at_position_exported(wanted, at);
			let taken = self.checker.get_type_at_position_exported(own, at);
			found.extend(self.filled_between(passed, taken, depth - 1));
		}
		found
	}

	fn collect_filled(&mut self, own: T, wanted: T, depth: usize, found: &mut Set<Filled>) {
		if is_promise(own) && !is_promise(wanted) {
			for held in self.arguments_of(own) {
				found.extend(self.filled_between(held, wanted, depth - 1));
			}
			return;
		}
		for (own, wanted) in self.values_inside(own).into_iter().zip(self.values_inside(wanted)) {
			found.extend(self.filled_between(own, wanted, depth - 1));
		}
		found.extend(self.filled_by_calls(own, wanted, depth));
		let (is_in_partial, is_library) = (is_partial(wanted), wanted.symbol().is_some_and(is_built_in));
		for &field in self.checker.get_properties_of_type(wanted) {
			let asked = self.definitions_of_symbol(field);
			let given = self.checker.get_property_of_type(own, field.name());
			if asked.is_empty() || given == Some(field) || (is_in_partial && is_left_out(given)) {
				continue;
			}
			let copied = given.map_or(&[][..], |given| self.definitions_of_symbol(given));
			if !copied.iter().any(|one| asked.iter().any(|other| one.key == other.key)) {
				found.insert(Filled { asked: field, given, is_in_partial });
			}
			if let Some(given) = given.filter(|_| !is_library) {
				let (held, taken) = (self.checker.get_type_of_symbol(given), self.checker.get_type_of_symbol(field));
				found.extend(self.filled_between(held, taken, depth - 1));
			}
		}
	}
}
