use tsrs_ast::{self as ast, Kind};

use crate::syntax::*;

pub fn is_literal_value(node: N) -> bool {
	is_function(node)
		|| matches!(
			node.kind(),
			Kind::ObjectLiteralExpression
				| Kind::ArrayLiteralExpression
				| Kind::StringLiteral
				| Kind::NumericLiteral
				| Kind::TemplateExpression
				| Kind::NoSubstitutionTemplateLiteral
				| Kind::TrueKeyword
				| Kind::FalseKeyword
				| Kind::NullKeyword
		)
}

fn values_at(node: N) -> Vec<N> {
	match node.kind() {
		Kind::VariableDeclaration | Kind::PropertyDeclaration if node.type_node().is_none() => Vec::new(),
		Kind::VariableDeclaration | Kind::PropertyDeclaration | Kind::Parameter | Kind::PropertyAssignment => {
			node.initializer().into_iter().collect()
		}
		Kind::ShorthandPropertyAssignment => {
			node.name().into_iter().filter(|&name| is(name, Kind::Identifier)).collect()
		}
		Kind::CallExpression | Kind::NewExpression => node.arguments().to_vec(),
		Kind::ReturnStatement | Kind::JsxExpression | Kind::YieldExpression => node.expression().into_iter().collect(),
		Kind::ArrowFunction => node.body().into_iter().filter(|&body| ast::is_expression(body)).collect(),
		Kind::ArrayLiteralExpression => node.elements().to_vec(),
		Kind::BinaryExpression => {
			let binary = node.as_binary_expression();
			if is(binary.operator_token, Kind::EqualsToken) { vec![binary.right.get()] } else { Vec::new() }
		}
		_ => Vec::new(),
	}
}

pub fn overwritten_at(node: N) -> Option<(N, N)> {
	let (target, value) = match node.kind() {
		Kind::BinaryExpression => {
			let binary = node.as_binary_expression();
			is(binary.operator_token, Kind::EqualsToken).then(|| (binary.left, binary.right.get()))
		}
		Kind::ForOfStatement => {
			let list = node.as_for_in_or_of_statement();
			Some((list.initializer, list.expression))
		}
		_ => None,
	}?;
	let is_pattern = matches!(target.kind(), Kind::ObjectLiteralExpression | Kind::ArrayLiteralExpression);
	(is_pattern || is(node, Kind::ForOfStatement) && !is(target, Kind::VariableDeclarationList))
		.then_some((target, value))
}

pub fn values_flowing_at(node: N) -> impl Iterator<Item = N> {
	values_at(node).into_iter().filter(|&value| !is_literal_value(value))
}
