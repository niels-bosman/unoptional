use tsrs_ast::Kind;

use super::Lane;
use super::doubts::Asked;
use super::origins::declaration_around;
use super::proof::{About, Proof};
use crate::syntax::*;

impl Lane {
	fn reads_untyped(&mut self, call: N, proof: Proof) -> bool {
		proof.about == About::Default
			&& self.body_behind(call).is_some_and(|function| self.returns_doubtful(function, proof))
	}

	fn is_property_doubtful(&mut self, access: N, proof: Proof) -> bool {
		let Some(name) = access.name().filter(|_| is_property_access(access)) else { return false };
		let Some(only) = self.value_at(name) else { return false };
		let filled = Some(only.node).filter(|&node| is(node, Kind::PropertyAssignment));
		let value = filled.and_then(|property| property.initializer());
		value.is_some_and(|value| self.may_be_value_of(value, access) && self.is_holder_doubtful(value, proof))
	}

	fn is_item_doubtful(&mut self, name: N, list: N, proof: Proof) -> bool {
		let Some(only) = self.value_at(name) else { return false };
		let Some(declared) = declaration_around(only.node) else { return false };
		let is_listed = ancestors(only.node)
			.take_while(|&around| around != declared)
			.any(|around| is(around, Kind::ArrayBindingPattern));
		let is_walked = declared.initializer() != Some(list);
		(is(declared, Kind::Parameter) && self.is_given_unchecked(declared))
			|| ((is_listed || is_walked)
				&& self
					.feeds_of_name(only.node, proof.on(About::Items))
					.into_iter()
					.any(|(value, of)| self.is_fed_doubtfully(value, of, proof.on(About::Holder))))
	}

	fn is_item_of_doubt(&mut self, access: N, is_whole: bool, proof: Proof) -> bool {
		let asked = if is_whole { proof } else { proof.on(About::Holder) };
		self.is_sure_item(access, proof) && self.is_fed_doubtfully(callee_of(access), About::Items, asked)
	}

	fn is_passed_from_doubt(&mut self, call: N, is_whole: bool, proof: Proof) -> bool {
		if is_whole {
			let taken = self.passed_by_library(call, proof.about);
			return taken.into_iter().any(|(value, of)| self.is_fed_doubtfully(value, of, proof));
		}
		let given = self.handed_on(call, About::Items, None);
		if !given.is_empty() {
			return given.into_iter().any(|(value, _)| self.is_holder_doubtful(value, proof));
		}
		let taken = self.passed_by_library(call, About::Items);
		taken.into_iter().any(|(value, of)| self.is_fed_doubtfully(value, of, proof.on(About::Holder)))
	}

	fn is_made_elsewhere(&mut self, at: N) -> bool {
		match at.kind() {
			Kind::CallExpression => {
				let callee = callee_of(at);
				let receiver = if is_property_access(callee) { callee_of(callee) } else { callee };
				self.body_behind(at).is_none()
					&& self.passed_by_library(at, About::Items).into_iter().all(|(value, _)| value != receiver)
			}
			Kind::PropertyAccessExpression
				if !at.parent().is_some_and(|call| is_call(call) && callee_of(call) == at) =>
			{
				!self.is_taken_from_holder(at)
			}
			_ => false,
		}
	}

	pub(super) fn is_holder_doubtful(&mut self, holder: N, proof: Proof) -> bool {
		self.is_doubtful_since(holder, Asked::Holder, proof)
	}

	pub(super) fn is_taken_from_doubt(&mut self, element: N, holder: N, proof: Proof) -> bool {
		let asked = if self.is_taken_from_holder(element) { Asked::Holder } else { Asked::HolderApart };
		self.is_doubtful_since(holder, asked, proof)
	}

	pub(super) fn is_doubtful_since(&mut self, value: N, asked: Asked, proof: Proof) -> bool {
		self.remembered((value, asked), proof, |lane| lane.is_any_step_doubtful(value, asked, proof))
	}

	fn is_any_step_doubtful(&mut self, value: N, asked: Asked, proof: Proof) -> bool {
		let (mut is_apart, mut is_inside) = (asked == Asked::HolderApart, false);
		let mut names = Vec::new();
		let mut at = value;
		while let Some(before) = self.step_back(at) {
			if is(at, Kind::Identifier) {
				if names.contains(&at) {
					return false;
				}
				names.push(at);
			}
			is_inside |= is(at, Kind::Identifier)
				&& !before.parent().is_some_and(|around| is(around, Kind::VariableDeclaration));
			let is_whole = asked == Asked::Whole && at == value;
			let was_apart = is_apart;
			is_apart |= self.is_made_elsewhere(at);
			let is_doubted = match at.kind() {
				Kind::AsExpression | Kind::TypeAssertionExpression => {
					self.is_untyped(before)
						|| (is(before, Kind::ObjectLiteralExpression) && self.is_incomplete(at, before))
				}
				Kind::Identifier => self.is_untyped(before) || (!is_apart && self.is_item_doubtful(at, before, proof)),
				Kind::ElementAccessExpression | Kind::PropertyAccessExpression
					if !is_apart && self.is_item_of_doubt(at, is_whole, proof) =>
				{
					true
				}
				Kind::CallExpression if !was_apart && self.is_passed_from_doubt(at, is_whole, proof) => true,
				Kind::CallExpression if self.is_invented(at) || self.reads_untyped(at, proof) => true,
				Kind::CallExpression if self.claims_too_much(at, proof) => true,
				Kind::CallExpression | Kind::PropertyAccessExpression | Kind::ElementAccessExpression => {
					(!is_inside && self.is_asked_needlessly(at)) || self.is_property_doubtful(at, proof)
				}
				_ => false,
			};
			if is_doubted {
				return true;
			}
			at = before;
		}
		false
	}
}
