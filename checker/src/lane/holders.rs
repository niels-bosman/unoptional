use tsrs_ast::Kind;

use super::Lane;
use super::doubt::{Proof, Trail};
use crate::syntax::*;

impl Lane {
	fn reads_untyped(&mut self, call: N, trail: Trail) -> bool {
		trail.proof == Proof::OfValues
			&& self.body_behind(call).is_some_and(|function| self.returns_doubtful(function, trail.proof))
	}

	fn is_property_doubtful(&mut self, access: N, trail: Trail) -> bool {
		let Some(name) = access.name().filter(|_| is_property_access(access)) else { return false };
		let [only] = self.definitions_at(name) else { return false };
		let filled = Some(only.node).filter(|&node| is(node, Kind::PropertyAssignment));
		filled.and_then(|property| property.initializer()).is_some_and(|value| self.is_holder_doubtful(value, trail))
	}

	pub(super) fn is_holder_doubtful(&mut self, value: N, mut trail: Trail) -> bool {
		let mut at = value;
		let mut is_inside = false;
		while trail.steps > 0 {
			trail = trail.next();
			let Some(before) = self.step_back(at) else { return false };
			is_inside |= is(at, Kind::Identifier)
				&& !before.parent().is_some_and(|around| is(around, Kind::VariableDeclaration));
			let is_doubted = match at.kind() {
				Kind::AsExpression | Kind::TypeAssertionExpression => {
					self.is_untyped(before)
						|| (is(before, Kind::ObjectLiteralExpression) && self.is_incomplete(at, before))
				}
				Kind::Identifier => self.is_untyped(before),
				Kind::CallExpression if self.is_invented(at) || self.reads_untyped(at, trail) => true,
				Kind::CallExpression if self.claims_too_much(at, trail.proof) => true,
				Kind::CallExpression | Kind::PropertyAccessExpression | Kind::ElementAccessExpression => {
					(!is_inside && self.is_asked_needlessly(at)) || self.is_property_doubtful(at, trail)
				}
				_ => false,
			};
			if is_doubted {
				return true;
			}
			at = before;
		}
		true
	}
}
