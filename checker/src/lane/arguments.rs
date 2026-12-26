use tsrs_ast::Kind;
use tsrs_checker::{Signature, SignatureKind, TypeFlags};
use tsrs_core::P;

use super::{Lane, T};
use crate::syntax::*;

fn depends_on_the_call(signature: P<Signature>, at: usize) -> bool {
	let generics = signature.type_parameters();
	let is_generic = |name: &str| generics.iter().any(|generic| generic.symbol().is_some_and(|own| own.name() == name));
	!generics.is_empty()
		&& signature.parameters().get(at).is_some_and(|parameter| {
			let written = parameter.value_declaration().and_then(|declaration| declaration.type_node());
			written
				.is_none_or(|written| contains(written, &|part| is(part, Kind::Identifier) && is_generic(part.text())))
		})
}

pub(super) fn place_among_arguments(value: N) -> Option<(N, usize)> {
	let call = value.parent().filter(|&parent| is_call_or_new(parent))?;
	let at = call.arguments().iter().position(|&argument| argument == value)?;
	let is_spread_before = call.arguments()[..=at].iter().any(|&argument| is(argument, Kind::SpreadElement));
	(!is_spread_before).then_some((call, at))
}

impl Lane {
	pub(super) fn signatures_offered(&mut self, call: N) -> &'static [P<Signature>] {
		let callee = callee_of(call);
		if matches!(callee.kind(), Kind::SuperKeyword | Kind::ImportKeyword) {
			return &[];
		}
		let t = self.type_at(callee);
		if !t.flags().intersects(TypeFlags::Object) {
			return &[];
		}
		let kind = if is_call(call) { SignatureKind::Call } else { SignatureKind::Construct };
		self.checker.get_signatures_of_type(t, kind)
	}

	pub(super) fn declaration_called(&mut self, call: N) -> Option<N> {
		match self.signatures_offered(call) {
			[only] => only.declaration(),
			_ => self.signature_of(call).declaration(),
		}
	}

	pub(super) fn bound_for(&mut self, value: N) -> Option<T> {
		let (call, at) = place_among_arguments(value)?;
		let taken = self.declaration_called(call)?.parameters().get(at)?.type_node()?;
		let t = self.type_at(taken);
		self.checker.get_base_constraint_of_type(t).filter(|_| t.flags().intersects(TypeFlags::TypeParameter))
	}

	pub(super) fn parameter_type_for(&mut self, value: N) -> Option<T> {
		let (call, at) = place_among_arguments(value)?;
		let &[only] = self.signatures_offered(call) else { return None };
		let is_rest = only.has_rest_parameter() && at + 1 >= only.parameters().len();
		(!is_rest && !depends_on_the_call(only, at)).then(|| self.checker.get_type_at_position_exported(only, at))
	}
}
