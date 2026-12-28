use tsrs_ast::Kind;
use tsrs_checker::Signature;
use tsrs_core::P;

use super::arguments::place_among_arguments;
use super::later::set_by_setter;
use super::loopholes::is_unknown;
use super::{Definition, Lane, T};
use crate::syntax::*;

#[derive(Default)]
pub struct Front {
	pub before: Vec<Definition>,
	pub is_unchecked: bool,
}

fn parameter_at(signature: P<Signature>, at: usize) -> Option<N> {
	let declaration = signature.declaration().filter(|declaration| declaration.body().is_none())?;
	declaration.parameters().get(at).copied()
}

impl Lane {
	fn signatures_expected_of(&mut self, function: N) -> Vec<P<Signature>> {
		let mut expected = Vec::new();
		match function.kind() {
			Kind::FunctionDeclaration | Kind::Constructor | Kind::SetAccessor => {}
			Kind::MethodDeclaration => {
				let owner = function.parent().expect("a method has an owner");
				let mut holders: Vec<T> = bases_of(owner).map(|base| self.type_at(base)).collect();
				if is(owner, Kind::ObjectLiteralExpression) {
					holders.extend(self.expected_at(owner));
				}
				for holder in holders {
					let described = self.checker.get_property_of_type(holder, name_of(function));
					expected.extend(described.map(|described| self.checker.get_type_of_symbol(described)));
				}
			}
			_ => expected.extend(self.expected_at(function)),
		}
		let mut signatures = Vec::new();
		for t in expected {
			self.signatures_in(t, &mut signatures);
		}
		signatures
	}

	pub(super) fn is_given_unchecked(&mut self, parameter: N) -> bool {
		let Some((function, at)) = place_among_parameters(parameter) else { return false };
		is_put_on_window(function)
			|| self.signatures_expected_of(function).into_iter().any(|signature| {
				let is_taken = at < signature.parameters().len() || signature.has_rest_parameter();
				is_taken && is_unknown(self.checker.get_type_at_position_exported(signature, at))
			})
	}

	pub(super) fn is_argument_left_out_by_library(&mut self, parameter: N) -> bool {
		let Some((function, at)) = place_among_parameters(parameter) else { return false };
		let given =
			self.signatures_expected_of(function).into_iter().filter_map(|signature| parameter_at(signature, at));
		given.filter(|&given| is_optional(given)).any(|given| self.definition_of(given).is_none())
	}

	pub(super) fn parameters_before(&mut self, parameter: N) -> Vec<Definition> {
		let Some((function, at)) = place_among_parameters(parameter) else { return Vec::new() };
		let signatures = self.signatures_expected_of(function);
		let before = signatures.into_iter().filter_map(|signature| parameter_at(signature, at));
		before.filter_map(|parameter| self.definition_of(parameter)).collect()
	}

	pub fn parameter_filled_by(&mut self, value: N) -> Option<Definition> {
		let (call, at) = place_among_arguments(value)?;
		let declaration = self.declaration_called(call).filter(|declaration| declaration.body().is_none())?;
		declaration.parameters().get(at).and_then(|&parameter| self.definition_of(parameter))
	}

	fn front_among(&mut self, expected: &[P<Signature>], at: usize) -> Front {
		let mut front = Front::default();
		let is_taken = |signature: &&P<Signature>| at < signature.parameters().len() || signature.has_rest_parameter();
		for &signature in expected.iter().filter(is_taken) {
			front.is_unchecked |= is_unknown(self.checker.get_type_at_position_exported(signature, at));
			let before = parameter_at(signature, at).and_then(|parameter| self.definition_of(parameter));
			front.before.extend(before);
		}
		front
	}

	pub fn front_of(&mut self, function: N, at: usize) -> Front {
		let expected = self.signatures_expected_of(function);
		self.front_among(&expected, at)
	}

	pub(super) fn front_of_setter(&mut self, element: N) -> Front {
		let mut front = Front::default();
		for setter in set_by_setter(element).handed {
			let given = self.front_of(setter, 0);
			front.is_unchecked |= given.is_unchecked;
			front.before.extend(given.before);
		}
		front
	}

	pub fn parameters_taken_by(&mut self, value: N) -> Vec<(usize, Definition)> {
		let mut own = Vec::new();
		let t = self.type_at(value);
		self.signatures_in(t, &mut own);
		let mut taken = Vec::new();
		for signature in own {
			for at in 0..signature.parameters().len() {
				let parameter = parameter_at(signature, at).and_then(|parameter| self.definition_of(parameter));
				taken.extend(parameter.map(|parameter| (at, parameter)));
			}
		}
		taken
	}

	pub fn fronts_of(&mut self, value: N, is_wanted: impl Fn(&Definition) -> bool) -> Vec<(Definition, Front)> {
		let mut wanted = self.parameters_taken_by(value);
		wanted.retain(|(_, parameter)| is_wanted(parameter));
		if wanted.is_empty() {
			return Vec::new();
		}
		let expected = self.signatures_expected_of(value);
		wanted.into_iter().map(|(at, own)| (own, self.front_among(&expected, at))).collect()
	}
}
