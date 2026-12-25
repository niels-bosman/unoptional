use tsrs_ast::{Kind, NodeFlags};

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

pub fn bases_of(node: N) -> impl Iterator<Item = N> {
	let clauses = node.class_like_data().and_then(|class| class.heritage_clauses.get());
	let clauses = clauses.map_or(&[][..], |clauses| clauses.nodes());
	clauses.iter().flat_map(|clause| clause.as_heritage_clause().types.get().nodes().iter().copied())
}

pub fn has_typed_fields(class: N) -> bool {
	!class.flags().intersects(NodeFlags::JavaScriptFile)
		&& class
			.members()
			.iter()
			.filter(|member| is(**member, Kind::PropertyDeclaration))
			.all(|field| field.type_node().is_some() || field.initializer().is_some())
}
