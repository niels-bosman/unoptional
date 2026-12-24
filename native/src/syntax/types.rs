use tsrs_ast::Kind;

use super::*;

pub fn argument_types(node: N) -> &'static [N] {
	match node.kind() {
		Kind::TypeReference | Kind::ImportType | Kind::ExpressionWithTypeArguments => node.type_arguments(),
		_ => &[],
	}
}

pub fn is_type_declaration(node: N) -> bool {
	matches!(node.kind(), Kind::InterfaceDeclaration | Kind::TypeAliasDeclaration)
}

pub fn is_type_owner(node: N) -> bool {
	is_type_declaration(node) || is(node, Kind::TypeLiteral)
}

pub fn type_owners(node: N) -> impl Iterator<Item = N> {
	std::iter::once(node).chain(ancestors(node)).filter(|&parent| is_type_owner(parent))
}

pub fn is_in_named_type(node: N) -> bool {
	ancestors(node).any(|parent| {
		is_type_owner(parent) && !(is(parent, Kind::TypeAliasDeclaration) && is_made_by_mapper(name_of(parent)))
	})
}
