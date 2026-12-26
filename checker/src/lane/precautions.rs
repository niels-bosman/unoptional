use tsrs_ast::Kind;
use tsrs_checker::TypeFlags;

use super::{Definition, Lane, Proof, parts_of};
use crate::syntax::*;

fn is_nothing(value: N, proof: Proof) -> bool {
	let bare = layers_of(value).last().unwrap_or(value);
	match bare.kind() {
		Kind::NullKeyword => proof.against_null,
		Kind::VoidExpression => !proof.against_null,
		Kind::Identifier => !proof.against_null && bare.text() == "undefined",
		_ => false,
	}
}

impl Lane {
	fn is_yes_or_no(&mut self, value: N) -> bool {
		let t = self.type_at(value);
		let t = self.checker.get_non_nullable_type(t);
		let parts = if t.is_union() { parts_of(t) } else { std::slice::from_ref(&t) };
		parts.iter().all(|part| part.flags().intersects(TypeFlags::BooleanLike))
	}

	fn is_guarded_by(&mut self, call: N) -> bool {
		let guard = self.declaration_called(call).and_then(|guard| guard.type_node());
		callee_name(callee_of(call)) == "Boolean" || guard.is_some_and(|claim| is(claim, Kind::TypePredicate))
	}

	fn is_weighed_in(&mut self, value: N, held: N, around: N, proof: Proof) -> bool {
		let binary = around.as_binary_expression();
		let is_first = binary.left == held;
		let other = if is_first { binary.right.get() } else { binary.left };
		match binary.operator_token.kind() {
			Kind::QuestionQuestionToken | Kind::QuestionQuestionEqualsToken | Kind::InstanceOfKeyword => is_first,
			Kind::BarBarToken
			| Kind::BarBarEqualsToken
			| Kind::AmpersandAmpersandToken
			| Kind::AmpersandAmpersandEqualsToken => is_first && !self.is_yes_or_no(value),
			Kind::EqualsEqualsToken | Kind::ExclamationEqualsToken => {
				[Proof::OF_TYPES, Proof::AGAINST_NULL].into_iter().any(|proof| is_nothing(other, proof))
			}
			Kind::EqualsEqualsEqualsToken | Kind::ExclamationEqualsEqualsToken => is_nothing(other, proof),
			_ => false,
		}
	}

	fn is_weighed(&mut self, value: N, held: N, proof: Proof) -> bool {
		let Some(around) = held.parent() else { return false };
		let is_weighed_here = match around.kind() {
			Kind::TypeOfExpression | Kind::SwitchStatement => true,
			Kind::BinaryExpression => self.is_weighed_in(value, held, around, proof),
			Kind::PrefixUnaryExpression | Kind::IfStatement | Kind::WhileStatement | Kind::DoStatement => {
				!self.is_yes_or_no(value)
			}
			Kind::ForStatement => around.as_for_statement().condition == Some(held) && !self.is_yes_or_no(value),
			Kind::ConditionalExpression => children(around).first() == Some(&held) && !self.is_yes_or_no(value),
			Kind::CallExpression if around.expression() != Some(held) => self.is_guarded_by(around),
			Kind::PropertyAccessExpression | Kind::ElementAccessExpression | Kind::CallExpression => {
				around.question_dot_token().is_some()
			}
			_ => false,
		};
		is_weighed_here || branches_of(around).contains(&held) && self.is_weighed(value, outermost_layer(around), proof)
	}

	pub fn is_precaution(&mut self, read: N, proof: Proof) -> bool {
		let value = outermost_layer(read);
		self.is_weighed(value, value, proof)
	}

	pub fn definitions_taken(&mut self, element: N) -> &'static [Definition] {
		self.property_taken(element).map_or(&[], |property| self.definitions_of_symbol(property))
	}
}
