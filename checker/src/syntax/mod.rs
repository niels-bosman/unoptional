mod declarations;
mod names;
mod pages;
mod positions;
mod styled;
mod types;

use tsrs_ast::{Kind, Node};
use tsrs_core::P;

pub use declarations::*;
pub use names::*;
pub use pages::*;
pub use positions::*;
pub use styled::*;
pub use types::*;

pub type N = P<Node>;

pub fn is(node: N, kind: Kind) -> bool {
	node.kind() == kind
}

pub fn is_function(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::ArrowFunction
			| Kind::Constructor
			| Kind::FunctionDeclaration
			| Kind::FunctionExpression
			| Kind::MethodDeclaration
			| Kind::SetAccessor
	)
}

pub fn walk(node: N, visit: &mut dyn FnMut(N)) {
	visit(node);
	node.for_each_child(&mut |child| {
		walk(child, visit);
		false
	});
}

pub fn children(node: N) -> Vec<N> {
	let mut found = Vec::new();
	node.for_each_child(&mut |child| {
		found.push(child);
		false
	});
	found
}

pub fn contains(root: N, matches: &dyn Fn(N) -> bool) -> bool {
	matches(root) || root.for_each_child(&mut |child| contains(child, matches))
}

pub fn ancestors(node: N) -> impl Iterator<Item = N> {
	std::iter::successors(node.parent(), |&parent| parent.parent())
}

pub fn has_modifier(node: N, kind: Kind) -> bool {
	node.modifier_nodes().iter().any(|modifier| modifier.kind() == kind)
}

pub fn is_hidden(member: N) -> bool {
	has_modifier(member, Kind::PrivateKeyword) || member.name().is_some_and(|name| is(name, Kind::PrivateIdentifier))
}

pub fn is_decorated(node: N) -> bool {
	has_modifier(node, Kind::Decorator)
}

pub fn is_filled_by_framework(parameter: N) -> bool {
	is_decorated(parameter) && parameter.parent().is_some_and(|function| is(function, Kind::MethodDeclaration))
}

pub fn is_ambient(node: N) -> bool {
	file_of(node).get().is_declaration_file()
		|| has_modifier(node, Kind::DeclareKeyword)
		|| ancestors(node).any(|parent| has_modifier(parent, Kind::DeclareKeyword))
}

fn is_layer(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::ParenthesizedExpression
			| Kind::NonNullExpression
			| Kind::AsExpression
			| Kind::TypeAssertionExpression
			| Kind::SatisfiesExpression
	)
}

pub fn layers_of(node: N) -> impl Iterator<Item = N> {
	std::iter::successors(Some(node), |&layer| is_layer(layer).then(|| layer.expression()).flatten())
}

pub fn outermost_layer(node: N) -> N {
	node.parent().filter(|&parent| is_layer(parent)).map_or(node, outermost_layer)
}

pub fn branches_of(value: N) -> Vec<N> {
	match value.kind() {
		Kind::ConditionalExpression => {
			let conditional = value.as_conditional_expression();
			vec![conditional.when_true, conditional.when_false]
		}
		Kind::BinaryExpression => {
			let binary = value.as_binary_expression();
			let gives_right = matches!(
				binary.operator_token.kind(),
				Kind::QuestionQuestionToken | Kind::BarBarToken | Kind::AmpersandAmpersandToken | Kind::CommaToken
			);
			if gives_right { vec![binary.right.get()] } else { Vec::new() }
		}
		_ => Vec::new(),
	}
}

pub fn sources_of(value: N) -> Vec<N> {
	match value.kind() {
		Kind::ConditionalExpression => {
			let conditional = value.as_conditional_expression();
			[conditional.when_true, conditional.when_false].into_iter().flat_map(sources_of).collect()
		}
		Kind::BinaryExpression => {
			let binary = value.as_binary_expression();
			if matches!(binary.operator_token.kind(), Kind::QuestionQuestionToken | Kind::BarBarToken) {
				[binary.left, binary.right.get()].into_iter().flat_map(sources_of).collect()
			} else {
				vec![value]
			}
		}
		Kind::AwaitExpression | Kind::ParenthesizedExpression | Kind::NonNullExpression => {
			value.expression().map_or_else(Vec::new, sources_of)
		}
		_ => vec![value],
	}
}

pub fn is_property_access(node: N) -> bool {
	is(node, Kind::PropertyAccessExpression)
}

pub fn is_call(node: N) -> bool {
	is(node, Kind::CallExpression)
}

pub fn is_call_or_new(node: N) -> bool {
	matches!(node.kind(), Kind::CallExpression | Kind::NewExpression)
}

pub fn callee_of(call: N) -> N {
	call.expression().expect("a call has a callee")
}

pub fn place_among_parameters(parameter: N) -> Option<(N, usize)> {
	let function = parameter.parent().filter(|_| is(parameter, Kind::Parameter))?;
	Some((function, function.parameters().iter().position(|&one| one == parameter)?))
}

pub fn variable_holding(node: N) -> Option<N> {
	let parent = node.parent()?;
	if is_call(parent) && parent.arguments().first() == Some(&node) && returns_what_it_wraps(callee_of(parent)) {
		return variable_holding(parent);
	}
	let holds = is(parent, Kind::VariableDeclaration)
		&& parent.initializer() == Some(node)
		&& parent.name().is_some_and(|name| is(name, Kind::Identifier));
	holds.then_some(parent)
}

pub fn loaded_specifier(node: N) -> Option<N> {
	let specifier = match node.kind() {
		Kind::ImportType => {
			let argument = node.as_import_type_node().argument;
			is(argument, Kind::LiteralType).then(|| argument.as_literal_type_node().literal)
		}
		Kind::CallExpression => {
			let callee = callee_of(node);
			let loads = is(callee, Kind::ImportKeyword) || callee_name(callee) == "require";
			loads.then(|| node.arguments().first().copied()).flatten()
		}
		_ => None,
	};
	specifier.filter(|&specifier| is(specifier, Kind::StringLiteral))
}
