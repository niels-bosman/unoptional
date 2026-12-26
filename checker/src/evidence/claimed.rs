use tsrs_ast::Kind;

use super::containers::loads_with_own_function;
use crate::lane::Lane;
use crate::syntax::*;

fn is_condition(value: N, around: N) -> bool {
	match around.kind() {
		Kind::PrefixUnaryExpression | Kind::TypeOfExpression => true,
		Kind::IfStatement => around.expression() == Some(value),
		Kind::ConditionalExpression => around.as_conditional_expression().condition == value,
		Kind::BinaryExpression => matches!(
			around.as_binary_expression().operator_token.kind(),
			Kind::EqualsEqualsEqualsToken
				| Kind::ExclamationEqualsEqualsToken
				| Kind::EqualsEqualsToken
				| Kind::ExclamationEqualsToken
		),
		_ => false,
	}
}

fn is_searched(value: N, around: N) -> bool {
	is(around, Kind::BinaryExpression) && {
		let search = around.as_binary_expression();
		is(search.operator_token, Kind::InKeyword) && search.right.get() == value
	}
}

pub fn is_only_peeked_at(claimed: N) -> bool {
	let (mut value, mut is_read) = (claimed, false);
	while let Some(around) = value.parent() {
		if is_searched(value, around) || is_condition(value, around) {
			return is_read || is_searched(value, around);
		}
		is_read |= is_property_access(around);
		if !(is_property_access(around) || matches!(around.kind(), Kind::ParenthesizedExpression | Kind::AsExpression))
		{
			return false;
		}
		value = around;
	}
	false
}

pub fn is_only_a_spare(generic: N) -> bool {
	let Some(function) = generic.parent().filter(|&function| is_function(function)) else { return false };
	let name = name_of(generic);
	let is_named = |root: N| contains(root, &|node| is(node, Kind::Identifier) && node.text() == name);
	let is_given = function.parameters().iter().any(|&parameter| is_named(parameter));
	let mut is_invented = false;
	walk(function, &mut |node| {
		is_invented |= match node.kind() {
			Kind::AsExpression => node.type_node().is_some_and(is_named),
			Kind::CallExpression => {
				!loads_with_own_function(node) && node.type_arguments().iter().any(|&argument| is_named(argument))
			}
			_ => false,
		}
	});
	is_given && !is_invented
}

pub fn really_checks(lane: &mut Lane, predicate: N) -> bool {
	let guard = predicate.as_type_predicate_node();
	let checked = text_of(Some(guard.parameter_name));
	let function = predicate.parent().filter(|&function| is_function(function));
	let Some((function, claimed)) = function.zip(guard.type_) else { return false };
	let asked = function.parameters().iter().find(|&&asked| name_of(asked) == checked).and_then(|asked| asked.name());
	let Some(asked) = asked else { return false };
	let is_tested = |node: N| is(node, Kind::Identifier) && node.text() == checked && is_only_peeked_at(node);
	let has_check = function.body().is_some_and(|body| contains(body, &is_tested));
	lane.is_part_of(claimed, asked, has_check)
}
