use tsrs_ast::Kind;

use crate::syntax::*;

fn is_named_in_an_export(name: &str, file: N) -> bool {
	children(file).into_iter().any(|statement| match statement.kind() {
		Kind::ExportDeclaration => contains(statement, &|node| is(node, Kind::Identifier) && node.text() == name),
		Kind::ExportAssignment => statement.expression().is_some_and(|value| text_of(Some(value)) == name),
		_ => false,
	})
}

fn file_node_of(node: N) -> N {
	ancestors(node).last().unwrap_or(node)
}

fn is_public(declaration: N, statement: N) -> bool {
	has_modifier(statement, Kind::ExportKeyword)
		|| statement
			.parent()
			.filter(|&around| is(around, Kind::SourceFile))
			.is_some_and(|file| is_named_in_an_export(name_of(declaration), file))
}

pub fn is_public_variable(variable: N) -> bool {
	ancestors(variable).nth(1).is_some_and(|statement| is_public(variable, statement))
}

fn is_local(variable: N) -> bool {
	ancestors(variable).nth(2).is_some_and(|around| !is(around, Kind::SourceFile))
}

fn is_returned_outside(place: N) -> bool {
	ancestors(place).find(|&around| is_function(around)).is_some_and(|function| {
		(is(function, Kind::FunctionDeclaration) && is_public(function, function)) || is_handed_out(function)
	})
}

pub fn is_hidden(member: N) -> bool {
	has_modifier(member, Kind::PrivateKeyword) || member.name().is_some_and(|name| is(name, Kind::PrivateIdentifier))
}

pub fn is_handed_out(node: N) -> bool {
	let Some(parent) = node.parent() else { return false };
	match parent.kind() {
		Kind::ExportAssignment => true,
		Kind::VariableDeclaration => {
			is_public_variable(parent) || (is(node, Kind::ObjectLiteralExpression) && is_local(parent))
		}
		Kind::ClassDeclaration => !is(node, Kind::Constructor) && !is_hidden(node) && is_public(parent, parent),
		Kind::ClassExpression => !is(node, Kind::Constructor) && !is_hidden(node) && is_handed_out(parent),
		Kind::ReturnStatement => is_returned_outside(parent),
		Kind::ArrowFunction => parent.body() == Some(node) && is_handed_out(parent),
		Kind::CallExpression | Kind::NewExpression => parent.arguments().contains(&node) && is_handed_out(parent),
		Kind::ParenthesizedExpression
		| Kind::ArrayLiteralExpression
		| Kind::ConditionalExpression
		| Kind::AsExpression
		| Kind::SatisfiesExpression
		| Kind::ObjectLiteralExpression
		| Kind::PropertyAssignment
		| Kind::ShorthandPropertyAssignment
		| Kind::PropertyDeclaration => is_handed_out(parent),
		_ => false,
	}
}

pub fn root_of(function: N) -> Option<&'static str> {
	let outer = ancestors(function).filter(|&around| is_function(around)).last().unwrap_or(function);
	let named = if is(outer, Kind::FunctionDeclaration) { Some(outer) } else { variable_holding(outer) }?;
	let name = name_of(named);
	let may_get_another_name =
		has_modifier(outer, Kind::DefaultKeyword) || is_named_in_an_export(name, file_node_of(outer));
	(!name.is_empty() && !may_get_another_name).then_some(name)
}
