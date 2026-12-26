use tsrs_ast::{Kind, SourceFile, is_assignment_operator};
use tsrs_core::P;

use crate::evidence::{ByDeclaration, Candidate};
use crate::lane::{Definition, Lane, Proof};
use crate::syntax::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Asks {
	Undefined,
	Null,
	Either,
}

pub type Reason = (&'static Candidate, Asks);

pub struct Reader<'a> {
	pub before: &'a mut Lane,
	pub after: &'a mut Lane,
	pub file: P<SourceFile>,
	pub copy: P<SourceFile>,
	pub required: &'a ByDeclaration,
	pub reasons: Vec<Reason>,
	pub is_direct: bool,
}

pub fn bare_of(value: N) -> N {
	let inner =
		Some(value).filter(|&value| is(value, Kind::ParenthesizedExpression)).and_then(|value| value.expression());
	inner.map_or(value, bare_of)
}

pub fn operands(node: N) -> Option<(Kind, N, N)> {
	let binary = Some(node).filter(|&node| is(node, Kind::BinaryExpression))?.as_binary_expression();
	Some((binary.operator_token.kind(), binary.left, binary.right.get()))
}

pub fn denied(node: N) -> Option<N> {
	let unary = Some(node).filter(|&node| is(node, Kind::PrefixUnaryExpression))?.as_prefix_unary_expression();
	(unary.operator == Kind::ExclamationToken).then_some(unary.operand)
}

fn nothing_in(node: N) -> Option<Asks> {
	match node.kind() {
		Kind::NullKeyword => Some(Asks::Null),
		Kind::Identifier if node.text() == "undefined" => Some(Asks::Undefined),
		_ => None,
	}
}

fn comparison_in(node: N) -> Option<(N, Asks, bool)> {
	let (operator, left, right) = operands(node)?;
	let (is_loose, is_equal) = match operator {
		Kind::EqualsEqualsToken => (true, true),
		Kind::ExclamationEqualsToken => (true, false),
		Kind::EqualsEqualsEqualsToken => (false, true),
		Kind::ExclamationEqualsEqualsToken => (false, false),
		_ => return None,
	};
	let (left, right) = (bare_of(left), bare_of(right));
	if is(left, Kind::TypeOfExpression) {
		let is_undefined = is(right, Kind::StringLiteral) && right.text() == "undefined";
		return left.expression().filter(|_| is_undefined).map(|value| (value, Asks::Undefined, is_equal));
	}
	let (value, asks) = nothing_in(right).map(|asks| (left, asks)).or_else(|| Some((right, nothing_in(left)?)))?;
	Some((value, if is_loose { Asks::Either } else { asks }, is_equal))
}

fn is_without_effect(node: N) -> bool {
	match node.kind() {
		Kind::Identifier
		| Kind::ThisKeyword
		| Kind::NullKeyword
		| Kind::TrueKeyword
		| Kind::FalseKeyword
		| Kind::StringLiteral
		| Kind::NumericLiteral => true,
		Kind::PropertyAccessExpression | Kind::ParenthesizedExpression | Kind::TypeOfExpression => {
			node.expression().is_some_and(is_without_effect)
		}
		Kind::PrefixUnaryExpression => denied(node).is_some_and(is_without_effect),
		Kind::BinaryExpression => operands(node).is_some_and(|(operator, left, right)| {
			!is_assignment_operator(operator) && is_without_effect(left) && is_without_effect(right)
		}),
		_ => false,
	}
}

pub fn skips_in(value: N) -> Vec<N> {
	let links = std::iter::successors(Some(value), |&link| match link.kind() {
		Kind::PropertyAccessExpression
		| Kind::ElementAccessExpression
		| Kind::CallExpression
		| Kind::NonNullExpression
		| Kind::ParenthesizedExpression => link.expression(),
		_ => None,
	});
	links.filter(|&link| is_skip(link)).filter_map(|link| link.expression()).collect()
}

pub fn is_skip(node: N) -> bool {
	matches!(node.kind(), Kind::PropertyAccessExpression | Kind::ElementAccessExpression | Kind::CallExpression)
		&& node.question_dot_token().is_some()
}

impl Reader<'_> {
	pub fn twin_of(&self, node: N) -> Option<N> {
		let (start, end) = (start_of(node, self.file), end_of(node));
		let mut at = self.copy.get().as_node();
		while !(is(at, node.kind()) && end_of(at) == end && start_of(at, self.copy) == start) {
			let holds = |child: &N| offset(child.pos()) <= start && end <= end_of(*child);
			at = children(at).into_iter().find(holds)?;
		}
		Some(at)
	}

	fn required_by(&self, definitions: &[Definition], asks: Asks) -> Vec<Reason> {
		let is_asked = |candidate: &&Candidate| match asks {
			Asks::Undefined => candidate.never_passed != "null",
			Asks::Null => candidate.never_passed == "null",
			Asks::Either => true,
		};
		let own = self.required.among(definitions).filter(is_asked).map(|candidate| (candidate, asks));
		if definitions.len() == 1 { own.collect() } else { Vec::new() }
	}

	pub fn is_given(&mut self, value: N, asks: Asks) -> bool {
		let value = bare_of(value);
		if let Some((Kind::QuestionQuestionToken, left, right)) = operands(value) {
			return asks == Asks::Either && (self.is_given(left, asks) || self.is_given(right, asks));
		}
		let definitions = self.before.definitions_checked(value);
		let (reasons, holders) = (self.required_by(definitions, asks), skips_in(value));
		let is_direct = !reasons.is_empty();
		let is_asked = is_direct || !holders.is_empty();
		if !is_asked || !holders.into_iter().all(|holder| self.is_given(holder, Asks::Either)) {
			return false;
		}
		let Some(twin) = self.twin_of(value) else { return false };
		let is_present = |lane: &mut Lane, at: N| proofs_for(asks).iter().all(|&proof| lane.is_present_at(at, proof));
		let is_new = is_direct || !is_present(self.before, value);
		let is_given = is_new && self.after.run(|after| is_present(after, twin));
		if is_given {
			self.reasons.extend(reasons);
			self.is_direct &= is_direct;
		}
		is_given
	}

	pub fn is_default_unused(&mut self, element: N) -> bool {
		let definitions = self.before.definitions_defaulted(element);
		let reasons = self.required_by(definitions, Asks::Undefined);
		let twin = self.twin_of(element).filter(|_| !reasons.is_empty());
		let is_given =
			twin.is_some_and(|twin| self.after.run(|after| after.is_unpacked_present(twin, Proof::OF_TYPES)));
		self.reasons.extend(reasons.into_iter().filter(|_| is_given));
		is_given
	}

	pub fn is_truthy(&mut self, value: N) -> bool {
		let value = bare_of(value);
		let is_given = self.is_given(value, Asks::Either);
		let twin = self.twin_of(value).filter(|_| is_given);
		twin.is_some_and(|twin| self.after.run(|after| after.is_always_truthy(twin)))
	}

	pub fn outcome_of(&mut self, condition: N) -> Option<bool> {
		let condition = bare_of(condition);
		if let Some(inner) = denied(condition) {
			return self.outcome_of(inner).map(|holds| !holds);
		}
		if let Some((value, asks, is_equal)) = comparison_in(condition) {
			return self.is_given(value, asks).then_some(!is_equal);
		}
		let stops = match operands(condition) {
			Some((Kind::AmpersandAmpersandToken, ..)) => false,
			Some((Kind::BarBarToken, ..)) => true,
			_ => return self.is_truthy(condition).then_some(true),
		};
		let (_, left, right) = operands(condition)?;
		match self.outcome_of(left) {
			Some(holds) if holds == stops => Some(stops),
			Some(_) => self.outcome_of(right),
			None => self.outcome_of(right).filter(|&holds| holds == stops && is_without_effect(left)),
		}
	}
}

fn proofs_for(asks: Asks) -> &'static [Proof] {
	match asks {
		Asks::Undefined => &[Proof::OF_TYPES],
		Asks::Null => &[Proof::AGAINST_NULL],
		Asks::Either => &[Proof::OF_TYPES, Proof::AGAINST_NULL],
	}
}
