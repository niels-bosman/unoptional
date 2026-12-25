use tsrs_ast::Kind;
use tsrs_checker::TypeFlags;

use super::Lane;
use super::origins::{returned_by, values_of, variable_around};
use crate::syntax::*;

const STEPS_BACK: usize = 12;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Proof {
	OfTypes,
	OfValues,
	AgainstNull,
}

impl Proof {
	pub(super) fn empties(self) -> TypeFlags {
		if self == Proof::AgainstNull { TypeFlags::Null } else { TypeFlags::Undefined | TypeFlags::Void }
	}
}

#[derive(Clone, Copy)]
pub(super) struct Trail {
	steps: usize,
	proof: Proof,
}

impl Trail {
	fn new(proof: Proof) -> Trail {
		Trail { steps: STEPS_BACK, proof }
	}

	fn next(self) -> Trail {
		Trail { steps: self.steps - 1, ..self }
	}
}

fn is_only_claimed(declaration: N) -> bool {
	if is(declaration, Kind::PropertyDeclaration) && has_modifier(declaration, Kind::DeclareKeyword) {
		return true;
	}
	let mark = match declaration.kind() {
		Kind::VariableDeclaration => declaration.as_variable_declaration().exclamation_token(),
		Kind::PropertyDeclaration => declaration.postfix_token(),
		_ => None,
	};
	mark.is_some_and(|mark| is(mark, Kind::ExclamationToken))
}

impl Lane {
	fn is_made_doubtful(&mut self, declaration: N, proof: Proof) -> bool {
		if proof == Proof::OfValues && is_only_claimed(declaration) {
			return true;
		}
		self.remembered(declaration, proof, |lane| {
			values_of(declaration).into_iter().any(|value| lane.may_be_absent(value, Trail::new(proof)))
		})
	}

	fn remembered(&mut self, node: N, proof: Proof, answer: impl FnOnce(&mut Lane) -> bool) -> bool {
		if let Some(&known) = self.doubted.get(&(node, proof)) {
			return known;
		}
		self.doubted.insert((node, proof), true);
		let answer = answer(self);
		self.doubted.insert((node, proof), answer);
		answer
	}

	fn is_name_doubtful(&mut self, name: N, trail: Trail) -> bool {
		let [only] = self.definitions_at(name) else { return false };
		match only.node.kind() {
			Kind::VariableDeclaration => {
				self.is_declared_as_present(name, trail.proof) && self.is_made_doubtful(only.node, trail.proof)
			}
			Kind::BindingElement if trail.proof == Proof::AgainstNull || only.node.initializer().is_none() => {
				let pattern = only.node.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern));
				let taken = text_of(only.node.property_name().or(only.node.name()));
				let holder = variable_around(only.node).and_then(|variable| variable.initializer());
				pattern.is_some_and(|pattern| self.is_looked_up(pattern, taken))
					|| holder.is_some_and(|holder| self.is_holder_doubtful(holder, trail))
			}
			Kind::Parameter => self.is_given_unchecked(only.node),
			_ => false,
		}
	}

	fn is_access_doubtful(&mut self, access: N, trail: Trail) -> bool {
		let holder = callee_of(access);
		let name = if is_property_access(access) {
			callee_name(access)
		} else {
			let key = access.as_element_access_expression().argument_expression;
			if matches!(key.kind(), Kind::StringLiteral | Kind::NumericLiteral) { key.text() } else { "" }
		};
		if self.is_looked_up(holder, name) || self.is_holder_doubtful(access, trail) {
			return true;
		}
		let [only] = self.definitions_at(access.name().unwrap_or(access)) else { return false };
		matches!(only.node.kind(), Kind::PropertyAssignment | Kind::PropertyDeclaration)
			&& self.is_made_doubtful(only.node, trail.proof)
	}

	fn returns_doubtful(&mut self, function: N, proof: Proof) -> bool {
		self.remembered(function, proof, |lane| {
			returned_by(function).into_iter().any(|value| match proof {
				Proof::OfTypes | Proof::AgainstNull => lane.hides_empty(value, proof) || lane.asks_needlessly(value),
				Proof::OfValues => lane.may_be_absent(value, Trail::new(proof)),
			})
		})
	}

	fn body_behind(&mut self, call: N) -> Option<N> {
		let declaration = self.signature_of(call).declaration();
		declaration.filter(|declaration| declaration.body().is_some())
	}

	fn reads_untyped(&mut self, call: N, trail: Trail) -> bool {
		trail.proof == Proof::OfValues
			&& self.body_behind(call).is_some_and(|function| self.returns_doubtful(function, trail.proof))
	}

	fn is_call_doubtful(&mut self, call: N, trail: Trail) -> bool {
		if self.is_holder_doubtful(call, trail) {
			return true;
		}
		let made =
			call.arguments().first().filter(|&&made| callee_name(callee_of(call)) == "useMemo" && is_function(made));
		let function = made.copied().or_else(|| self.body_behind(call));
		function.is_some_and(|function| self.returns_doubtful(function, trail.proof))
	}

	fn is_property_doubtful(&mut self, access: N, trail: Trail) -> bool {
		let Some(name) = access.name().filter(|_| is_property_access(access)) else { return false };
		let [only] = self.definitions_at(name) else { return false };
		let filled = Some(only.node).filter(|&node| is(node, Kind::PropertyAssignment));
		filled.and_then(|property| property.initializer()).is_some_and(|value| self.is_holder_doubtful(value, trail))
	}

	fn is_holder_doubtful(&mut self, value: N, mut trail: Trail) -> bool {
		let mut at = value;
		while trail.steps > 0 {
			trail = trail.next();
			let Some(before) = self.step_back(at) else { return false };
			let is_doubted = match at.kind() {
				Kind::AsExpression | Kind::TypeAssertionExpression => {
					self.is_untyped(before)
						|| (is(before, Kind::ObjectLiteralExpression) && self.is_incomplete(at, before))
				}
				Kind::Identifier => self.is_untyped(before),
				Kind::CallExpression if self.is_invented(at) || self.reads_untyped(at, trail) => true,
				Kind::CallExpression | Kind::PropertyAccessExpression | Kind::ElementAccessExpression => {
					self.is_asked_needlessly(at) || self.is_property_doubtful(at, trail)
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

	fn may_be_absent(&mut self, value: N, trail: Trail) -> bool {
		let never_ends = self.type_at(value).flags().intersects(TypeFlags::Never);
		!never_ends && (!self.is_present_at(value, trail.proof) || self.is_doubtful(value, trail))
	}

	fn is_doubtful(&mut self, value: N, trail: Trail) -> bool {
		let bare = layers_of(value).last().unwrap_or(value);
		if trail.steps == 0 {
			return true;
		}
		if layers_of(value).any(|layer| is(layer, Kind::NonNullExpression)) || !self.is_present_at(bare, trail.proof) {
			return true;
		}
		let trail = trail.next();
		match bare.kind() {
			Kind::Identifier => self.is_name_doubtful(bare, trail),
			Kind::PropertyAccessExpression | Kind::ElementAccessExpression => self.is_access_doubtful(bare, trail),
			Kind::CallExpression => self.is_call_doubtful(bare, trail),
			Kind::AwaitExpression => bare.expression().is_some_and(|value| self.is_doubtful(value, trail)),
			_ => branches_of(bare).into_iter().any(|branch| self.may_be_absent(branch, trail)),
		}
	}

	pub fn is_possibly_absent(&mut self, value: N, proof: Proof) -> bool {
		!self.is_present_at(value, proof) || self.is_doubtful(value, Trail::new(proof))
	}
}
