use tsrs_ast::{Kind, NodeFlags};

use super::exposed::hides_its_body;
use crate::syntax::*;

pub(super) fn has_typed_fields(class: N) -> bool {
	!class.flags().intersects(NodeFlags::JavaScriptFile)
		&& class
			.members()
			.iter()
			.filter(|member| is(**member, Kind::PropertyDeclaration))
			.all(|field| field.type_node().is_some() || field.initializer().is_some())
}

fn can_end_by_type(node: N) -> bool {
	let is_optional_call = is(node, Kind::ExpressionStatement)
		&& node.expression().is_some_and(|call| call.flags().intersects(NodeFlags::OptionalChain));
	is(node, Kind::SwitchStatement)
		|| is_optional_call
		|| (!is_function(node) && node.for_each_child(&mut can_end_by_type))
}

fn has_own_result(function: N) -> bool {
	if is(function, Kind::Constructor) {
		return function.parent().is_some_and(has_typed_fields);
	}
	let annotation = function.function_like_data().and_then(|data| data.type_.get());
	match annotation {
		Some(annotation) => !contains(annotation, &|node| is(node, Kind::TypeQuery)),
		None => hides_its_body(function) && !function.body().is_some_and(can_end_by_type),
	}
}

fn functions_in(declaration: N) -> Vec<N> {
	match declaration.kind() {
		Kind::FunctionDeclaration | Kind::MethodDeclaration => vec![declaration],
		Kind::ClassDeclaration => {
			declaration.members().iter().copied().filter(|&member| is(member, Kind::Constructor)).collect()
		}
		Kind::VariableDeclaration | Kind::PropertyDeclaration if declaration.type_node().is_none() => declaration
			.initializer()
			.filter(|value| matches!(value.kind(), Kind::ArrowFunction | Kind::FunctionExpression))
			.into_iter()
			.collect(),
		_ => Vec::new(),
	}
}

pub(super) fn mentions_any(names: &[&str], node: N) -> bool {
	contains(node, &|inner| is(inner, Kind::Identifier) && names.contains(&inner.text()))
}

fn parts_without(names: &[&str], node: N, found: &mut Vec<N>) {
	if !mentions_any(names, node) {
		found.push(node);
	} else if matches!(node.kind(), Kind::Parameter | Kind::PropertySignature)
		&& let Some(literal) = node.type_node().filter(|&annotation| is(annotation, Kind::TypeLiteral))
	{
		for &member in literal.members() {
			parts_without(names, member, found);
		}
	}
}

pub(super) fn seen_only_by_callers(declaration: N) -> Vec<N> {
	let mut found = Vec::new();
	if declaration.flags().intersects(NodeFlags::JavaScriptFile) {
		return found;
	}
	for function in functions_in(declaration) {
		if function.body().is_none() || !has_own_result(function) {
			continue;
		}
		let class = Some(declaration).filter(|&owner| is(owner, Kind::ClassDeclaration));
		let owners = std::iter::once(function).chain(class);
		let generics: Vec<&str> = owners.flat_map(|owner| owner.type_parameters()).map(|&own| name_of(own)).collect();
		for &parameter in function.parameters().iter().filter(|parameter| parameter.modifier_nodes().is_empty()) {
			parts_without(&generics, parameter, &mut found);
		}
	}
	found
}
