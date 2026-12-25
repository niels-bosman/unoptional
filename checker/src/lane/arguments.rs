use tsrs_ast::Kind;
use tsrs_checker::{Signature, TypeFlags};
use tsrs_core::P;

use super::{Lane, T};
use crate::syntax::*;

impl Lane {
	fn only_signature_of(&mut self, callee: N) -> Option<P<Signature>> {
		if matches!(callee.kind(), Kind::SuperKeyword | Kind::ImportKeyword) {
			return None;
		}
		let t = self.type_at(callee);
		if !t.flags().intersects(TypeFlags::Object) {
			return None;
		}
		match self.call_signatures(t) {
			[only] if only.type_parameters().is_empty() && !only.has_rest_parameter() => Some(*only),
			_ => None,
		}
	}

	pub(super) fn parameter_type_for(&mut self, value: N) -> Option<T> {
		let call = value.parent().filter(|&parent| is(parent, Kind::CallExpression))?;
		let at = call.arguments().iter().position(|&argument| argument == value)?;
		if call.arguments().iter().any(|&argument| is(argument, Kind::SpreadElement)) {
			return None;
		}
		let signature = self.only_signature_of(callee_of(call))?;
		Some(self.checker.get_type_at_position_exported(signature, at))
	}
}
