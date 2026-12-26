use tsrs_ast::{self as ast, Kind};

use super::escapes::is_public_variable;
use super::index::Index;
use super::templates::{Tag, Template};
use crate::syntax::*;

#[derive(Clone, Copy)]
pub enum Use {
	Mention,
	Export,
	ExportedWrapper,
	Markup,
	Call(N),
	Value(N),
}

fn value_use(node: N) -> Use {
	if ast::is_expression(node) { Use::Value(node) } else { Use::Mention }
}

fn is_first_argument(node: N, matches: impl Fn(&str) -> bool) -> bool {
	node.parent().is_some_and(|parent| {
		is_call(parent) && parent.arguments().first() == Some(&node) && matches(callee_name(callee_of(parent)))
	})
}

fn outermost_of(node: N) -> N {
	let Some(parent) = node.parent() else { return node };
	let is_wrapped = matches!(parent.kind(), Kind::ParenthesizedExpression | Kind::NonNullExpression)
		|| access_of(node).is_some()
		|| is_first_argument(node, is_made_by_mapper);
	if is_wrapped { outermost_of(parent) } else { node }
}

fn is_only_compared(list: N) -> bool {
	const HOOKS: [&str; 6] =
		["useEffect", "useLayoutEffect", "useInsertionEffect", "useCallback", "useMemo", "useImperativeHandle"];
	list.parent().is_some_and(|call| {
		is_call(call)
			&& HOOKS.contains(&callee_name(callee_of(call)))
			&& call.arguments().iter().skip(1).any(|&argument| argument == list)
	})
}

fn wrapper_around(node: N) -> Option<N> {
	if is_first_argument(node, |callee| matches!(callee, "memo" | "forwardRef")) {
		return node.parent();
	}
	ancestors(node).skip(1).take(4).find(|&around| styled_base(around) == Some(node))
}

fn is_exported_wrapper(call: N) -> bool {
	call.parent().is_some_and(|around| match around.kind() {
		Kind::CallExpression => is_exported_wrapper(around),
		Kind::ExportAssignment => true,
		Kind::VariableDeclaration => is_public_variable(around),
		_ => false,
	})
}

fn use_of_expression(name: N) -> Use {
	let node = outermost_of(name);
	let Some(parent) = node.parent() else { return Use::Mention };
	let is_marked_as_used = parent.parent().is_some_and(|parent| is(parent, Kind::ExpressionStatement));
	if is(parent, Kind::ArrayLiteralExpression) && (is_marked_as_used || is_only_compared(parent)) {
		return Use::Mention;
	}
	if is_call_or_new(parent) && callee_of(parent) == node {
		return Use::Call(parent);
	}
	if is_property_access(parent) && parent.expression() == Some(node) {
		return if matches!(callee_name(parent), "apply" | "bind" | "call") { value_use(node) } else { Use::Mention };
	}
	match wrapper_around(node) {
		Some(wrapper) if is_exported_wrapper(wrapper) => Use::ExportedWrapper,
		Some(wrapper) if variable_holding(outermost_layer(wrapper)).is_some() => Use::Mention,
		_ => value_use(node),
	}
}

pub fn is_rendered(hook: N) -> bool {
	hook.parent().is_some_and(|call| is_call(call) && callee_name(callee_of(call)).starts_with("renderHook"))
}

pub fn class_built_on(base: N) -> Option<N> {
	let class = ancestors(base).nth(2).filter(|class| class.class_like_data().is_some())?;
	bases_of(class)
		.any(|named| is(named, Kind::ExpressionWithTypeArguments) && named.expression() == Some(base))
		.then_some(class)
}

pub fn calls_through_super(base: N) -> Vec<N> {
	let mut found = Vec::new();
	if let Some(class) = class_built_on(base) {
		walk(class, &mut |node| {
			if is_call(node) && is(callee_of(node), Kind::SuperKeyword) {
				found.push(node);
			}
		});
	}
	found
}

fn is_only_named(name: N, parent: N) -> bool {
	matches!(parent.kind(), Kind::ImportSpecifier | Kind::ImportClause | Kind::TypeQuery | Kind::JsxClosingElement)
		|| ast::is_part_of_type_node(name)
		|| (!is_property_access(parent) && parent.name() == Some(name))
}

pub fn use_of(name: N, start: u32, template: &Template) -> Use {
	let Some(parent) = name.parent() else { return Use::Mention };
	if matches!(parent.kind(), Kind::ExportSpecifier | Kind::ExportAssignment) {
		return Use::Export;
	}
	if is_only_named(name, parent) {
		return if is(parent, Kind::ShorthandPropertyAssignment) { value_use(name) } else { Use::Mention };
	}
	let is_tag_name =
		matches!(parent.kind(), Kind::JsxOpeningElement | Kind::JsxSelfClosingElement) && parent.tag_name() == name;
	match template.tag_at(start) {
		_ if is_tag_name => Use::Markup,
		Tag::Opening => Use::Markup,
		Tag::Closing => Use::Mention,
		Tag::None => use_of_expression(name),
	}
}

fn owner_of(node: N) -> &'static str {
	if is_property_access(node) { owner_of(callee_of(node)) } else { callee_name(node) }
}

pub fn can_name_receiver(name: N, index: &Index) -> bool {
	let Some(access) = access_of(name).filter(|_| !index.member_names.contains(name.text())) else { return true };
	let owner = owner_of(access);
	index.namespace_names.contains(owner) || is_made_by_mapper(owner)
}
