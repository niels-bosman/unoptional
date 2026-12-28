use tsrs_ast::{Kind, is_assignment_target};

use super::{Lane, Proof};
use crate::syntax::*;

pub(super) fn is_same(one: N, other: N) -> bool {
	match (one.kind(), other.kind()) {
		(Kind::Identifier, Kind::Identifier) => one.text() == other.text(),
		(Kind::ThisKeyword, Kind::ThisKeyword) => true,
		(Kind::PropertyAccessExpression, Kind::PropertyAccessExpression) => {
			callee_name(one) == callee_name(other) && is_same(callee_of(one), callee_of(other))
		}
		_ => false,
	}
}

fn is_done_elsewhere(change: N, value: N) -> bool {
	let around: Vec<N> = ancestors(value).collect();
	ancestors(change).any(|function| is_function(function) && !around.contains(&function))
}

fn function_around(value: N) -> Option<N> {
	ancestors(value).filter(|&around| is_function(around)).last().or_else(|| ancestors(value).last())
}

fn changes_in(scope: Option<N>, value: N) -> Vec<N> {
	let parts: Vec<N> =
		std::iter::successors(Some(value), |&part| is_property_access(part).then(|| callee_of(part))).collect();
	let mut found = Vec::new();
	if let Some(scope) = scope {
		walk(scope, &mut |node| {
			let is_change = parts.iter().any(|&part| is_same(part, node)) && is_assignment_target(node);
			found.extend(is_change.then_some(node));
		});
	}
	found
}

pub(super) fn is_changed_after(value: N, check: N) -> bool {
	let changes = changes_in(function_around(value), value);
	changes.into_iter().any(|change| change.pos() > check.pos() || is_done_elsewhere(change, value))
}

pub(super) fn last_set_before(value: N) -> Option<N> {
	let changes = changes_in(function_around(value), value).into_iter();
	changes.filter(|change| change.end() <= value.pos()).max_by_key(|change| change.end())
}

fn runs_between(start: N, value: N) -> bool {
	function_around(value).is_some_and(|scope| {
		contains(scope, &|node| {
			matches!(node.kind(), Kind::CallExpression | Kind::AwaitExpression)
				&& node.pos() >= start.end()
				&& node.end() <= value.pos()
		})
	})
}

impl Lane {
	pub(super) fn is_emptied_since(&mut self, value: N, start: N, proof: Proof) -> bool {
		runs_between(start, value)
			&& changes_in(ancestors(value).last(), value).into_iter().any(|change| {
				let set = change.parent().filter(|&set| is(set, Kind::BinaryExpression));
				is_done_elsewhere(change, value)
					&& !set.is_some_and(|set| self.is_present_at(set.as_binary_expression().right.get(), proof))
			})
	}
}
