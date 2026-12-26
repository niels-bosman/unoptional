use tsrs_ast::Kind;

use super::handing::always_returns;
use super::origins::returned_by;
use super::proof::Proof;
use super::{Lane, SEARCH_DEPTH};
use crate::syntax::*;

fn bare_of(value: N) -> N {
	layers_of(value).last().unwrap_or(value)
}

fn is_named(value: N, name: &str) -> bool {
	let bare = bare_of(value);
	is(bare, Kind::Identifier) && bare.text() == name
}

fn is_read_from(value: N, name: &str) -> bool {
	let bare = bare_of(value);
	matches!(bare.kind(), Kind::PropertyAccessExpression | Kind::ElementAccessExpression)
		&& (is_named(callee_of(bare), name) || is_read_from(callee_of(bare), name))
}

fn is_nothing(value: N) -> bool {
	is(value, Kind::NullKeyword) || (is(value, Kind::Identifier) && value.text() == "undefined")
}

fn rules_out(value: N, nothing: N, name: &str, is_loose: bool, proof: Proof) -> bool {
	let is_kind = is(value, Kind::TypeOfExpression) && value.expression().is_some_and(|value| is_named(value, name));
	if is_kind {
		return !proof.against_null && is(nothing, Kind::StringLiteral) && nothing.text() == "undefined";
	}
	let is_asked = is(nothing, Kind::NullKeyword) == proof.against_null;
	is_named(value, name) && is_nothing(nothing) && (is_loose || is_asked)
}

fn denies(predicate: N) -> bool {
	let is_empty = |part: N| {
		is(part, Kind::UndefinedKeyword)
			|| (is(part, Kind::LiteralType) && is(part.as_literal_type_node().literal, Kind::NullKeyword))
	};
	predicate.type_node().is_some_and(|claimed| {
		is_empty(claimed) || (is(claimed, Kind::UnionType) && children(claimed).into_iter().all(is_empty))
	})
}

impl Lane {
	fn compares_with_something(&mut self, value: N, other: N, name: &str, proof: Proof) -> bool {
		let is_kind =
			is(value, Kind::TypeOfExpression) && value.expression().is_some_and(|value| is_named(value, name));
		if is_kind {
			let nothing = if proof.against_null { "object" } else { "undefined" };
			return is(other, Kind::StringLiteral) && other.text() != nothing;
		}
		(is_named(value, name) || is_read_from(value, name)) && !self.may_be_absent(other, proof)
	}

	fn is_ruled_out_by_call(&mut self, call: N, name: &str, proof: Proof) -> bool {
		let is_asked = call.arguments().iter().any(|&argument| is_named(argument, name));
		let guard = self.declaration_called(call).filter(|_| is_asked);
		let Some(claim) = guard.and_then(|guard| guard.type_node()).filter(|&claim| is(claim, Kind::TypePredicate))
		else {
			return false;
		};
		let mentions = |kind: Kind| contains(claim, &|part| is(part, kind));
		denies(claim) && mentions(if proof.against_null { Kind::NullKeyword } else { Kind::UndefinedKeyword })
	}

	fn is_listed(&mut self, call: N, proof: Proof) -> bool {
		let callee = callee_of(call);
		is_property_access(callee) && matches!(callee_name(callee), "has" | "includes") && {
			let t = self.type_at(callee_of(callee));
			let held = self.arguments_of(t);
			!held.is_empty() && held.into_iter().all(|held| self.is_present(held, proof))
		}
	}

	fn is_proven_by_call(&mut self, call: N, name: &str, proof: Proof, depth: usize) -> bool {
		let Some(at) = call.arguments().iter().position(|&argument| is_named(argument, name)) else { return false };
		if matches!(callee_name(callee_of(call)), "Boolean" | "isArray" | "isPlainObject")
			|| self.is_listed(call, proof)
		{
			return true;
		}
		self.declaration_called(call).is_some_and(|guard| self.does_guard(guard, at, proof, depth))
	}

	fn is_proven_in(&mut self, condition: N, name: &str, proof: Proof, depth: usize) -> bool {
		let condition = bare_of(condition);
		match condition.kind() {
			Kind::Identifier => condition.text() == name,
			Kind::PropertyAccessExpression => is_read_from(condition, name),
			Kind::CallExpression => self.is_proven_by_call(condition, name, proof, depth),
			Kind::PrefixUnaryExpression => {
				let denied = condition.as_prefix_unary_expression();
				let inner = bare_of(denied.operand);
				let is_twice = is(inner, Kind::PrefixUnaryExpression)
					&& inner.as_prefix_unary_expression().operator == Kind::ExclamationToken;
				denied.operator == Kind::ExclamationToken
					&& if is_twice {
						self.is_proven_in(inner.as_prefix_unary_expression().operand, name, proof, depth)
					} else {
						is_call(inner) && self.is_ruled_out_by_call(inner, name, proof)
					}
			}
			Kind::BinaryExpression => {
				let binary = condition.as_binary_expression();
				let (left, right) = (bare_of(binary.left), bare_of(binary.right.get()));
				match binary.operator_token.kind() {
					Kind::AmpersandAmpersandToken => {
						self.is_proven_in(left, name, proof, depth) || self.is_proven_in(right, name, proof, depth)
					}
					Kind::BarBarToken => {
						self.is_proven_in(left, name, proof, depth) && self.is_proven_in(right, name, proof, depth)
					}
					Kind::EqualsEqualsEqualsToken | Kind::EqualsEqualsToken => {
						self.compares_with_something(left, right, name, proof)
					}
					Kind::ExclamationEqualsEqualsToken => rules_out(left, right, name, false, proof),
					Kind::ExclamationEqualsToken => rules_out(left, right, name, true, proof),
					Kind::InstanceOfKeyword => is_named(left, name),
					Kind::InKeyword => is_named(right, name),
					_ => false,
				}
			}
			_ => false,
		}
	}

	pub(super) fn does_guard(&mut self, guard: N, at: usize, proof: Proof, depth: usize) -> bool {
		if !guard.type_node().is_some_and(|written| is(written, Kind::TypePredicate)) {
			return false;
		}
		if self.definition_of(guard).is_none() {
			return true;
		}
		let Some(name) = guard.parameters().get(at).map(|&asked| name_of(asked)) else { return false };
		match returned_by(guard)[..] {
			[only] if depth < SEARCH_DEPTH && !name.is_empty() && always_returns(guard) => {
				self.is_proven_in(only, name, proof, depth + 1)
			}
			_ => false,
		}
	}
}
