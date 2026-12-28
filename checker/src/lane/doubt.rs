use tsrs_ast::Kind;
use tsrs_checker::TypeFlags;

use super::Lane;
use super::choices::choices_of;
use super::doubts::Asked;
use super::handing::{always_returns, leaves_returned};
use super::holes::is_called_on;
use super::later::settles_later;
use super::loopholes::is_unknown;
use super::proof::{About, Proof};
use crate::syntax::*;

pub(super) fn is_made_from_nothing(value: N) -> bool {
	is_call(value) && is_called_on(value, "Object", &["create"])
}

impl Lane {
	fn is_always_given(&mut self, call: N, proof: Proof) -> bool {
		let Some(function) = Some(call).filter(|&call| is_call(call)).and_then(|call| self.body_behind(call)) else {
			return false;
		};
		!self.is_untyped(call)
			&& always_returns(function)
			&& !self.returns_doubtful(function, proof)
			&& !self.is_handed_doubt(call, proof)
	}

	fn is_access_doubtful(&mut self, access: N, proof: Proof) -> bool {
		let holder = callee_of(access);
		let name = if is_property_access(access) {
			callee_name(access)
		} else {
			let key = access.as_element_access_expression().argument_expression;
			if matches!(key.kind(), Kind::StringLiteral | Kind::NumericLiteral) { key.text() } else { "" }
		};
		let is_found_or_undefined = proof.against_null && name.is_empty();
		if (!is_found_or_undefined && self.is_looked_up(holder, name))
			|| self.is_doubtful_since(access, Asked::Whole, proof)
		{
			return true;
		}
		let may_be_missing = if proof.against_null {
			self.is_left_out_by_library(holder, name)
		} else {
			self.may_be_undone(holder, name) || self.is_key_doubtful(access, proof)
		};
		if may_be_missing {
			return true;
		}
		let Some(only) = self.value_at(access.name().unwrap_or(access)) else { return false };
		match only.node.kind() {
			Kind::PropertyAssignment
			| Kind::ShorthandPropertyAssignment
			| Kind::PropertyDeclaration
			| Kind::VariableDeclaration => self.is_declared_as_present(access, proof) && self.is_made_doubtful(only.node, proof),
			Kind::GetAccessor => self.returns_doubtful(only.node, proof),
			_ => false,
		}
	}

	fn is_key_doubtful(&mut self, access: N, proof: Proof) -> bool {
		let key = self.key_looked_up(access, proof);
		key.is_some_and(|key| self.is_doubtful(key, proof.on(About::Name)))
	}

	fn leaves_a_choice_open(&mut self, function: N, proof: Proof) -> bool {
		!proof.against_null
			&& (self.may_return_nothing(function)
				|| choices_of(function).into_iter().any(|choice| self.is_doubtful(choice, proof.on(About::Name))))
	}

	pub(super) fn returns_doubtful(&mut self, function: N, proof: Proof) -> bool {
		self.remembered((function, Asked::Result), proof, |lane| {
			lane.leaves_a_choice_open(function, proof)
				|| leaves_returned(function)
					.into_iter()
					.any(|value| lane.asks_needlessly(value) || lane.may_be_absent(value, proof))
		})
	}

	fn is_call_doubtful(&mut self, call: N, proof: Proof) -> bool {
		if self.is_doubtful_since(call, Asked::Whole, proof) || self.is_doubtful_behind_overloads(call, proof) {
			return true;
		}
		let made =
			call.arguments().first().filter(|&&made| callee_name(callee_of(call)) == "useMemo" && is_function(made));
		match made.copied().or_else(|| self.body_behind(call)) {
			Some(function) => {
				self.returns_doubtful(function, proof) || (made.is_none() && self.is_handed_doubt(call, proof))
			}
			None => self.is_called_by_type(call, proof) && self.is_doubtful(callee_of(call), proof.on(About::Results)),
		}
	}

	pub(super) fn never_ends(&mut self, value: N) -> bool {
		self.type_at(value).flags().intersects(TypeFlags::Never)
	}

	pub(super) fn may_be_absent(&mut self, value: N, proof: Proof) -> bool {
		if is_made_from_nothing(value) {
			return false;
		}
		self.pretends_to_be_given(value)
			|| !self.never_ends(value) && (!self.is_told_at(value, proof) || self.is_doubtful(value, proof))
	}

	pub(super) fn is_wrongly_told(&mut self, value: N, proof: Proof) -> bool {
		if is_made_from_nothing(value) {
			return false;
		}
		let is_known = |lane: &mut Lane| !lane.expected_at(value).is_some_and(is_unknown);
		(self.is_untyped(value) && is_known(self))
			|| self.pretends_to_be_given(value)
			|| (self.is_told_at(value, proof) && self.is_doubtful(value, proof))
	}

	pub(super) fn is_doubtful(&mut self, value: N, proof: Proof) -> bool {
		self.remembered((value, Asked::Value), proof, |lane| match proof.about {
			About::Items | About::Holder => lane.are_items_doubtful(value, proof),
			About::Results => lane.are_results_doubtful(value, proof),
			_ => lane.is_value_doubtful(value, proof),
		})
	}

	fn is_value_doubtful(&mut self, value: N, proof: Proof) -> bool {
		let bare = layers_of(value).last().unwrap_or(value);
		let is_claimed = |lane: &mut Lane, layer: N| match proof.about {
			About::Name => lane.is_claimed(layer, proof),
			_ => is(layer, Kind::NonNullExpression),
		};
		if layers_of(value).any(|layer| is_claimed(self, layer)) {
			return true;
		}
		if !self.is_told_at(bare, proof) {
			return !self.is_always_given(bare, proof);
		}
		if let Some(is_proven) = self.finding_of_checks(bare, proof) {
			return !is_proven;
		}
		match bare.kind() {
			Kind::Identifier => self.is_name_doubtful(bare, proof),
			Kind::PropertyAccessExpression | Kind::ElementAccessExpression => self.is_access_doubtful(bare, proof),
			Kind::CallExpression => self.is_call_doubtful(bare, proof),
			Kind::AwaitExpression => bare.expression().is_some_and(|value| self.is_doubtful(value, proof)),
			Kind::NewExpression => settles_later(bare) && self.is_fed_doubtfully(bare, About::Items, proof),
			_ => branches_of(bare).into_iter().any(|branch| self.may_be_absent(branch, proof)),
		}
	}

	pub fn is_possibly_absent(&mut self, value: N, proof: Proof) -> bool {
		if proof.about == About::Told {
			return self.is_wrongly_told(value, proof.on(About::Value));
		}
		(!proof.is_inside() && !self.is_present_at(value, proof)) || self.is_doubtful(value, proof)
	}
}
