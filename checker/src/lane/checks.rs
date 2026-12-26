use tsrs_ast::{Kind, is_assignment_target};

use super::{Lane, Proof};
use crate::syntax::*;

fn is_same(one: N, other: N) -> bool {
	match (one.kind(), other.kind()) {
		(Kind::Identifier, Kind::Identifier) => one.text() == other.text(),
		(Kind::ThisKeyword, Kind::ThisKeyword) => true,
		(Kind::PropertyAccessExpression, Kind::PropertyAccessExpression) => {
			callee_name(one) == callee_name(other) && is_same(callee_of(one), callee_of(other))
		}
		_ => false,
	}
}

fn leaves(statement: N) -> bool {
	match statement.kind() {
		Kind::Block => children(statement).last().is_some_and(|&last| leaves(last)),
		kind => matches!(
			kind,
			Kind::ReturnStatement | Kind::ThrowStatement | Kind::ContinueStatement | Kind::BreakStatement
		),
	}
}

struct Condition {
	written: N,
	is_met: bool,
}

fn condition_of(around: N, inner: N) -> Option<Condition> {
	let (written, is_met) = match around.kind() {
		Kind::IfStatement => (around.expression()?, around.as_if_statement().then_statement == inner),
		Kind::WhileStatement => (around.expression()?, true),
		Kind::ConditionalExpression => {
			let choice = around.as_conditional_expression();
			(choice.condition, choice.when_true == inner)
		}
		Kind::BinaryExpression => {
			let binary = around.as_binary_expression();
			match binary.operator_token.kind() {
				Kind::AmpersandAmpersandToken => (binary.left, true),
				Kind::BarBarToken => (binary.left, false),
				_ => return None,
			}
		}
		_ => return None,
	};
	(written != inner).then_some(Condition { written, is_met })
}

fn conditions_before(value: N) -> Vec<Condition> {
	let mut found = Vec::new();
	let mut inner = value;
	for around in ancestors(value) {
		found.extend(condition_of(around, inner));
		if matches!(around.kind(), Kind::Block | Kind::SourceFile | Kind::CaseClause | Kind::DefaultClause) {
			let before = children(around).into_iter().take_while(|&statement| statement != inner);
			let checks = before.filter(|&statement| {
				is(statement, Kind::IfStatement) && leaves(statement.as_if_statement().then_statement)
			});
			found.extend(checks.filter_map(|check| Some(Condition { written: check.expression()?, is_met: false })));
		}
		inner = around;
	}
	found
}

fn is_written(value: N) -> bool {
	let is_literal = matches!(
		value.kind(),
		Kind::StringLiteral
			| Kind::NoSubstitutionTemplateLiteral
			| Kind::NumericLiteral
			| Kind::NullKeyword
			| Kind::TrueKeyword
			| Kind::FalseKeyword
	);
	is_literal || (is(value, Kind::Identifier) && value.text() == "undefined")
}

fn is_compared_to_another(value: N, around: N) -> bool {
	if !is(around, Kind::BinaryExpression) {
		return false;
	}
	let binary = around.as_binary_expression();
	let other = if binary.left == value { binary.right.get() } else { binary.left };
	let is_comparison = matches!(
		binary.operator_token.kind(),
		Kind::EqualsEqualsToken
			| Kind::EqualsEqualsEqualsToken
			| Kind::ExclamationEqualsToken
			| Kind::ExclamationEqualsEqualsToken
	);
	is_comparison && !is_written(other)
}

fn is_done_elsewhere(change: N, value: N) -> bool {
	let around: Vec<N> = ancestors(value).collect();
	ancestors(change).any(|function| is_function(function) && !around.contains(&function))
}

fn is_changed_after(value: N, check: N) -> bool {
	let parts: Vec<N> =
		std::iter::successors(Some(value), |&part| is_property_access(part).then(|| callee_of(part))).collect();
	let scope = ancestors(value).filter(|&around| is_function(around)).last().or_else(|| ancestors(value).last());
	scope.is_some_and(|scope| {
		contains(scope, &|node| {
			parts.iter().any(|&part| is_same(part, node))
				&& is_assignment_target(node)
				&& (node.pos() > check.pos() || is_done_elsewhere(node, value))
		})
	})
}

fn always_holds(named: N, condition: &Condition) -> bool {
	let parts: Vec<N> = ancestors(named).take_while(|&around| Some(around) != condition.written.parent()).collect();
	let mut is_met = condition.is_met;
	for around in parts.into_iter().rev() {
		match around.kind() {
			Kind::PrefixUnaryExpression => is_met = !is_met,
			Kind::BinaryExpression => match around.as_binary_expression().operator_token.kind() {
				Kind::AmpersandAmpersandToken if !is_met => return false,
				Kind::BarBarToken if is_met => return false,
				Kind::AmpersandAmpersandToken | Kind::BarBarToken => {}
				_ => return true,
			},
			Kind::ParenthesizedExpression => {}
			_ => return true,
		}
	}
	true
}

impl Lane {
	fn is_proven_by(&mut self, named: N, condition: N, proof: Proof) -> Option<bool> {
		let mut inner = named;
		while inner != condition {
			let around = inner.parent()?;
			if is_compared_to_another(inner, around) {
				return None;
			}
			if is_call(around) && callee_of(around) != inner {
				let declaration = self.declaration_called(around)?;
				let claims = declaration.type_node().is_some_and(|written| is(written, Kind::TypePredicate));
				let at = around.arguments().iter().position(|&argument| argument == inner);
				return claims.then(|| at.is_some_and(|at| self.does_guard(declaration, at, proof, 0)));
			}
			inner = around;
		}
		Some(true)
	}

	pub(super) fn is_checked_here(&mut self, value: N, proof: Proof) -> bool {
		self.finding_of_checks(value, proof) == Some(true)
	}

	pub(super) fn finding_of_checks(&mut self, value: N, proof: Proof) -> Option<bool> {
		let is_name = is(value, Kind::Identifier) || is_property_access(value);
		let is_name = is_name && self.is_present_at(value, proof);
		if !is_name || (self.is_declared_as_present(value, proof) && !self.is_declared_generic(value, proof)) {
			return None;
		}
		let made = self.value_at(value).filter(|only| is(only.node, Kind::VariableDeclaration));
		if made.and_then(|only| only.node.initializer()).is_some_and(|made| self.is_present_at(made, proof)) {
			return None;
		}
		let mut finding = None;
		for condition in conditions_before(value) {
			let mut named = Vec::new();
			walk(condition.written, &mut |node| named.extend(is_same(node, value).then_some(node)));
			let mut checks = Vec::new();
			for named in named {
				let check = self.is_proven_by(named, condition.written, proof);
				checks.extend(check.map(|is_proven| (is_proven, always_holds(named, &condition))));
			}
			let is_proven = checks.contains(&(true, true)) || checks.iter().all(|&(is_proven, _)| is_proven);
			if checks.is_empty() || (is_proven && is_changed_after(value, condition.written)) {
				continue;
			}
			if is_proven {
				return Some(true);
			}
			finding = Some(false);
		}
		finding
	}
}
