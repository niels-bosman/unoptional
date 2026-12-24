use tsrs_ast::Kind;

use super::*;

pub fn text_of(name: Option<N>) -> &'static str {
	match name {
		Some(name) if matches!(name.kind(), Kind::Identifier | Kind::PrivateIdentifier | Kind::StringLiteral) => {
			name.text()
		}
		_ => "",
	}
}

pub fn name_of(declaration: N) -> &'static str {
	text_of(declaration.name())
}

pub fn callee_name(callee: N) -> &'static str {
	if is_property_access(callee) {
		return callee.name().map_or("", |name| name.text());
	}
	if is(callee, Kind::Identifier) { callee.text() } else { "" }
}

pub fn last_name_of(node: N) -> &'static str {
	if is(node, Kind::QualifiedName) { node.as_qualified_name().right.text() } else { callee_name(node) }
}

pub fn access_of(member: N) -> Option<N> {
	member.parent().filter(|&parent| is_property_access(parent) && parent.name() == Some(member))
}

pub fn is_only_a_name(node: N) -> bool {
	let is_right_of = |parent: N| is(parent, Kind::QualifiedName) && parent.as_qualified_name().right == node;
	access_of(node).is_some() || node.parent().is_some_and(is_right_of)
}

pub fn is_made_by_mapper(name: &str) -> bool {
	name.starts_with("__VLS_")
}

pub fn is_component_wrapper(callee: N) -> bool {
	matches!(callee_name(callee), "memo" | "forwardRef" | "defineAsyncComponent")
}

pub fn returns_what_it_wraps(callee: N) -> bool {
	is_component_wrapper(callee) || returns_its_function(callee)
}

pub fn returns_its_function(callee: N) -> bool {
	matches!(callee_name(callee), "useCallback" | "useEffectEvent")
}

pub fn is_jsx_file(name: &str) -> bool {
	name.ends_with(".tsx") || name.ends_with(".jsx")
}
