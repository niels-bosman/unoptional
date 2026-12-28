use tsrs_ast::{Kind, NodeFlags, is_assignment_target};

use super::About;
use super::origins::declaration_around;
use crate::syntax::*;

pub(super) fn scope_of(declaration: N) -> Option<N> {
	ancestors(declaration).find(|&around| {
		is_function(around)
			|| matches!(around.kind(), Kind::SourceFile | Kind::ClassDeclaration | Kind::ClassExpression)
	})
}

fn assignments_in(scope: N, visit: &mut dyn FnMut(N, N)) {
	walk(scope, &mut |node| {
		if is(node, Kind::BinaryExpression) {
			let binary = node.as_binary_expression();
			if matches!(
				binary.operator_token.kind(),
				Kind::EqualsToken
					| Kind::QuestionQuestionEqualsToken
					| Kind::BarBarEqualsToken
					| Kind::AmpersandAmpersandEqualsToken
			) {
				visit(binary.left, binary.right.get());
			}
		}
	});
}

fn scope_of_changes(declaration: N) -> Option<N> {
	let list = declaration_around(declaration).and_then(|variable| variable.parent());
	let is_constant = list.is_some_and(|list| list.flags().intersects(NodeFlags::Const));
	scope_of(declaration).filter(|_| !is_constant && !name_of(declaration).is_empty())
}

pub(super) fn assigned_later(declaration: N) -> Vec<N> {
	let mut found = Vec::new();
	if let Some(scope) = scope_of_changes(declaration) {
		assignments_in(scope, &mut |target, value| {
			if is(target, Kind::Identifier) && target.text() == name_of(declaration) {
				found.push(value);
			}
		});
	}
	found
}

fn list_assigned_to(pattern: N) -> Option<N> {
	let assignment = pattern.parent().filter(|&around| is(around, Kind::BinaryExpression))?;
	let assignment = assignment.as_binary_expression();
	let is_assigned = is(pattern, Kind::ArrayLiteralExpression)
		&& is(assignment.operator_token, Kind::EqualsToken)
		&& assignment.left == pattern;
	is_assigned.then(|| assignment.right.get())
}

pub(super) enum Taken {
	From(N, usize),
	Somehow,
}

pub(super) fn taken_later(declaration: N) -> Vec<Taken> {
	let mut found = Vec::new();
	let Some(scope) = scope_of_changes(declaration) else { return found };
	walk(scope, &mut |node| {
		if !is(node, Kind::Identifier) || node.text() != name_of(declaration) || !is_assignment_target(node) {
			return;
		}
		let Some(around) = node.parent() else { return };
		if matches!(around.kind(), Kind::BinaryExpression | Kind::PrefixUnaryExpression | Kind::PostfixUnaryExpression)
		{
			return;
		}
		let list = list_assigned_to(around);
		let at = list.and_then(|_| around.elements().iter().position(|&element| element == node));
		found.push(list.zip(at).map_or(Taken::Somehow, |(list, at)| Taken::From(list, at)));
	});
	found
}

fn values_added_by(call: N) -> &'static [N] {
	let given = call.arguments();
	match callee_name(callee_of(call)) {
		"add" | "push" | "set" | "unshift" => given,
		"splice" => given.get(2..).unwrap_or(&[]),
		"fill" => given.get(..1).unwrap_or(&[]),
		_ => &[],
	}
}

pub(super) fn settles_later(made: N) -> bool {
	is(made, Kind::NewExpression) && callee_name(callee_of(made)) == "Promise"
}

pub(super) fn has_holes(made: N) -> bool {
	let given = made.arguments();
	if callee_name(callee_of(made)) == "Array" {
		return given.len() == 1 && !is(given[0], Kind::SpreadElement);
	}
	let length = given.first().filter(|&&from| is(from, Kind::ObjectLiteralExpression));
	let callee = callee_of(made);
	let is_made_from =
		is_property_access(callee) && callee_name(callee) == "from" && callee_name(callee_of(callee)) == "Array";
	is_made_from
		&& given.len() == 1
		&& length.is_some_and(|from| from.properties().iter().any(|&property| name_of(property) == "length"))
}

#[derive(Default)]
pub(super) struct Settled {
	pub(super) values: Vec<N>,
	pub(super) handed: Vec<N>,
}

fn uses_of(function: N, scope: N) -> Settled {
	let mut found = Settled::default();
	walk(scope, &mut |node| {
		if is(node, Kind::Identifier) && node.text() == name_of(function) && node.parent() != Some(function) {
			match node.parent().filter(|&call| is_call(call) && callee_of(call) == node) {
				Some(call) => found.values.extend(call.arguments().first()),
				None => found.handed.push(node),
			}
		}
	});
	found
}

pub(super) fn settled_by(made: N) -> Settled {
	let executor = made.arguments().first().copied().filter(|&executor| is_function(executor));
	let settle = executor.and_then(|executor| executor.parameters().first().copied());
	let uses = executor.zip(settle).filter(|_| settles_later(made));
	uses.map_or_else(Settled::default, |(executor, settle)| uses_of(settle, executor))
}

pub(super) fn item_given(value: N) -> (N, About) {
	let spread = Some(value).filter(|&value| is(value, Kind::SpreadElement)).and_then(|value| value.expression());
	spread.map_or((value, About::Value), |list| (list, About::Items))
}

pub(super) fn filled_later(declaration: N) -> Vec<(N, About)> {
	let mut found = Vec::new();
	let name = name_of(declaration);
	let Some(scope) = scope_of(declaration).filter(|_| !name.is_empty()) else { return found };
	walk(scope, &mut |node| {
		if is_call(node) && is_property_access(callee_of(node)) && callee_name(callee_of(callee_of(node))) == name {
			found.extend(values_added_by(node).iter().map(|&value| item_given(value)));
		}
	});
	assignments_in(scope, &mut |target, value| {
		let is_item = is(target, Kind::ElementAccessExpression) || matches!(callee_name(target), "current" | "value");
		if is_item && !is(target, Kind::Identifier) && callee_name(callee_of(target)) == name {
			found.push((value, About::Value));
		}
	});
	found
}

pub(super) fn set_by_setter(element: N) -> Settled {
	let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ArrayBindingPattern));
	match pattern.map(|pattern| pattern.elements()) {
		Some([first, setter, ..]) if *first == element && !name_of(*setter).is_empty() => {
			scope_of(element).map_or_else(Settled::default, |scope| uses_of(*setter, scope))
		}
		_ => Settled::default(),
	}
}
