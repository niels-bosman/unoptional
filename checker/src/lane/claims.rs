use tsrs_ast::Kind;

use crate::syntax::*;

pub fn is_never_set(field: N) -> bool {
	let is_set_in = |class: N| {
		let constructors = class.members().iter().filter(|&&member| is(member, Kind::Constructor));
		constructors.copied().any(|constructor| {
			contains(constructor, &|node| {
				is(node, Kind::BinaryExpression) && {
					let binary = node.as_binary_expression();
					is(binary.operator_token, Kind::EqualsToken)
						&& is_property_access(binary.left)
						&& is(callee_of(binary.left), Kind::ThisKeyword)
						&& callee_name(binary.left) == name_of(field)
				}
			})
		})
	};
	is(field, Kind::PropertyDeclaration)
		&& !is_decorated(field)
		&& field.initializer().is_none()
		&& field.parent().is_some_and(|class| !is_set_in(class))
}

pub fn is_only_claimed(declaration: N) -> bool {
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
