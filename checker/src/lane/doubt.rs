use tsrs_ast::Kind;
use tsrs_checker::TypeFlags;

use super::Lane;
use super::claims::{is_never_set, is_only_claimed};
use super::holes::names_a_key;
use super::origins::{returned_by, values_of};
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
	pub(super) steps: usize,
	pub(super) proof: Proof,
}

impl Trail {
	fn new(proof: Proof) -> Trail {
		Trail { steps: STEPS_BACK, proof }
	}

	pub(super) fn next(self) -> Trail {
		Trail { steps: self.steps - 1, ..self }
	}
}

impl Lane {
	fn is_made_doubtful(&mut self, declaration: N, proof: Proof) -> bool {
		if proof != Proof::AgainstNull
			&& (is_only_claimed(declaration) || (!self.checks_fields && is_never_set(declaration)))
		{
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
				let list = only.node.initializer().is_none().then(|| self.value_behind(only.node)).flatten();
				list.is_some_and(|list| self.is_holder_doubtful(list, trail))
					|| (self.is_declared_as_present(name, trail.proof) && self.is_made_doubtful(only.node, trail.proof))
			}
			Kind::BindingElement if trail.proof == Proof::AgainstNull || only.node.initializer().is_none() => {
				let pattern = only.node.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern));
				let taken = text_of(only.node.property_name().or(only.node.name()));
				let holder = self.value_behind(only.node).filter(|&holder| !names_a_key(only.node, holder));
				pattern.is_some_and(|pattern| {
					self.is_looked_up(pattern, taken)
						|| (trail.proof == Proof::AgainstNull && self.is_left_out_by_library(pattern, taken))
				}) || holder.is_some_and(|holder| self.is_untyped(holder) || self.is_holder_doubtful(holder, trail))
			}
			Kind::Parameter => {
				let holder = self.value_behind(only.node);
				self.is_given_unchecked(only.node)
					|| is_filled_by_framework(only.node)
					|| holder.is_some_and(|holder| self.is_holder_doubtful(holder, trail))
			}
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
		let may_be_missing = if trail.proof == Proof::AgainstNull {
			self.is_left_out_by_library(holder, name)
		} else {
			self.may_be_undone(holder, name) || self.is_key_claimed(access)
		};
		if may_be_missing {
			return true;
		}
		let [only] = self.definitions_at(access.name().unwrap_or(access)) else { return false };
		match only.node.kind() {
			Kind::PropertyAssignment | Kind::PropertyDeclaration => {
				self.is_declared_as_present(access, trail.proof) && self.is_made_doubtful(only.node, trail.proof)
			}
			Kind::GetAccessor => self.returns_doubtful(only.node, trail.proof),
			_ => false,
		}
	}

	fn is_handed_back(&mut self, value: N) -> bool {
		matches!(self.definitions_at(value), [only] if is(only.node, Kind::Parameter))
			&& self.type_at(value).flags().intersects(TypeFlags::TypeParameter)
	}

	pub(super) fn returns_doubtful(&mut self, function: N, proof: Proof) -> bool {
		self.remembered(function, proof, |lane| {
			returned_by(function).into_iter().any(|value| {
				let bare = layers_of(value).last().unwrap_or(value);
				!lane.is_handed_back(bare)
					&& !lane.never_ends(bare)
					&& (lane.asks_needlessly(value) || lane.is_doubtful(value, Trail::new(proof)))
			})
		})
	}

	pub(super) fn body_behind(&mut self, call: N) -> Option<N> {
		let declaration = self.declaration_called(call);
		declaration.filter(|declaration| declaration.body().is_some())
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

	fn never_ends(&mut self, value: N) -> bool {
		self.type_at(value).flags().intersects(TypeFlags::Never)
	}

	fn may_be_absent(&mut self, value: N, trail: Trail) -> bool {
		!self.never_ends(value) && (!self.is_present_at(value, trail.proof) || self.is_doubtful(value, trail))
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
