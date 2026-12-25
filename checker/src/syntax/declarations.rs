use tsrs_ast::Kind;

use super::*;

pub fn names_declared_by(declaration: N) -> Vec<&'static str> {
	let Some(name) = declaration.name() else { return Vec::new() };
	let elements = children(name).into_iter().filter(|&child| is(child, Kind::BindingElement));
	let own = Some(text_of(Some(name))).filter(|text| !text.is_empty());
	own.into_iter().chain(elements.flat_map(names_declared_by)).collect()
}

pub fn is_declaration(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::FunctionDeclaration
			| Kind::ClassDeclaration
			| Kind::InterfaceDeclaration
			| Kind::TypeAliasDeclaration
			| Kind::EnumDeclaration
			| Kind::ModuleDeclaration
	)
}

pub fn is_augmentation(node: N) -> bool {
	is(node, Kind::ModuleDeclaration)
		&& node.name().is_some_and(|name| is(name, Kind::StringLiteral) || name.text() == "global")
}

pub fn is_optional(declaration: N) -> bool {
	let mark =
		if is(declaration, Kind::Parameter) { declaration.question_token() } else { declaration.postfix_token() };
	mark.is_some_and(|mark| is(mark, Kind::QuestionToken))
}
