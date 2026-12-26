use tsrs_ast::Kind;

use super::cut::{Cut, Scissors};
use super::given::{Asks, Reader, Reason, bare_of, denied, is_skip, operands};
use crate::syntax::*;

pub struct Found {
	pub node: N,
	pub reasons: Vec<Reason>,
	pub cut: Option<Cut>,
}

pub struct Finder<'a> {
	pub reader: Reader<'a>,
	pub scissors: Scissors,
	pub found: Vec<Found>,
	pub is_quiet: bool,
}

fn stops(operator: Kind) -> Option<bool> {
	match operator {
		Kind::AmpersandAmpersandToken => Some(false),
		Kind::BarBarToken => Some(true),
		_ => None,
	}
}

impl Finder<'_> {
	fn ask<T>(&mut self, question: impl FnOnce(&mut Reader) -> Option<T>) -> Option<T> {
		self.reader.reasons.clear();
		self.reader.is_direct = true;
		question(&mut self.reader)
	}

	fn outcome(&mut self, condition: N) -> Option<bool> {
		self.ask(|reader| reader.outcome_of(condition))
	}

	fn is_given(&mut self, value: N) -> bool {
		self.ask(|reader| reader.is_given(value, Asks::Either).then_some(())).is_some()
	}

	fn note(&mut self, node: N, cut: Option<Cut>) -> bool {
		let reasons = std::mem::take(&mut self.reader.reasons);
		let cut = cut.filter(|_| self.reader.is_direct);
		let is_removed = cut.is_some();
		if is_removed || !self.is_quiet {
			self.found.push(Found { node, reasons, cut });
		}
		is_removed
	}

	pub fn visit(&mut self, node: N) {
		match node.kind() {
			Kind::IfStatement => self.visit_if(node),
			Kind::ConditionalExpression => self.visit_ternary(node),
			Kind::BinaryExpression => self.visit_binary(node),
			Kind::BindingElement => self.visit_default(node),
			Kind::PrefixUnaryExpression if self.outcome(node).is_some() => {
				self.note(node, None);
				self.visit_quietly(children(node));
			}
			_ => {
				if is_skip(node) {
					self.visit_skip(node);
				}
				self.visit_all(children(node));
			}
		}
	}

	fn visit_all(&mut self, nodes: impl IntoIterator<Item = N>) {
		for node in nodes {
			self.visit(node);
		}
	}

	fn visit_quietly(&mut self, nodes: impl IntoIterator<Item = N>) {
		let was_quiet = std::mem::replace(&mut self.is_quiet, true);
		self.visit_all(nodes);
		self.is_quiet = was_quiet;
	}

	fn visit_default(&mut self, node: N) {
		if let Some((default, name)) = node.initializer().zip(node.name())
			&& self.ask(|reader| reader.is_default_unused(node).then_some(())).is_some()
		{
			let cut = self.scissors.span(end_of(name), end_of(default));
			self.note(node, cut);
			return self.visit(name);
		}
		self.visit_all(children(node));
	}

	fn visit_skip(&mut self, node: N) {
		let (Some(mark), Some(holder)) = (node.question_dot_token(), node.expression()) else { return };
		if self.is_given(holder) {
			let end = end_of(mark);
			let end = if is(node, Kind::PropertyAccessExpression) { end - 1 } else { end };
			let cut = self.scissors.span(end_of(mark) - 2, end);
			self.note(node, cut);
		}
	}

	fn visit_if(&mut self, node: N) {
		let choice = node.as_if_statement();
		let (then, otherwise) = (choice.then_statement, choice.else_statement);
		if let Some(holds) = self.outcome(choice.expression) {
			let kept = if holds { Some(then) } else { otherwise };
			let cut = self.scissors.statement(node, kept);
			if self.note(node, cut) {
				return self.visit_all(kept);
			}
			self.visit_quietly([choice.expression]);
		} else {
			self.visit_condition(choice.expression);
		}
		self.visit(then);
		self.visit_all(otherwise);
	}

	fn visit_ternary(&mut self, node: N) {
		let choice = node.as_conditional_expression();
		if let Some(holds) = self.outcome(choice.condition) {
			let kept = if holds { choice.when_true } else { choice.when_false };
			let cut = self.scissors.keep(node, kept);
			if self.note(node, cut) {
				return self.visit(kept);
			}
			self.visit_quietly([choice.condition]);
		} else {
			self.visit_condition(choice.condition);
		}
		self.visit_all([choice.when_true, choice.when_false]);
	}

	fn visit_condition(&mut self, node: N) {
		let bare = bare_of(node);
		if let Some(inner) = denied(bare) {
			return self.visit_condition(inner);
		}
		let Some((operator, left, right)) = operands(bare) else { return self.visit(bare) };
		let Some(stops) = stops(operator) else { return self.visit(bare) };
		for (one, other) in [(left, right), (right, left)] {
			if self.outcome(one) == Some(!stops) {
				let cut = self.scissors.keep(bare, other);
				if !self.note(bare, cut) {
					self.visit_quietly([one]);
				}
				return self.visit_condition(other);
			}
		}
		self.visit_condition(left);
		self.visit_condition(right);
	}

	fn visit_binary(&mut self, node: N) {
		let Some((operator, left, right)) = operands(node) else { return };
		let kept = match operator {
			Kind::QuestionQuestionToken => self.is_given(left).then_some(left),
			Kind::BarBarToken if self.ask(|reader| reader.is_truthy(left).then_some(())).is_some() => Some(left),
			Kind::AmpersandAmpersandToken | Kind::BarBarToken => {
				let goes_on = stops(operator).map(|stops| !stops);
				self.outcome(left).filter(|&holds| Some(holds) == goes_on).map(|_| right)
			}
			_ => None,
		};
		if let Some(kept) = kept {
			let cut = self.scissors.keep(node, kept);
			if self.note(node, cut) {
				return self.visit(kept);
			}
			return self.visit_quietly([left, right]);
		}
		let is_target = matches!(
			operator,
			Kind::QuestionQuestionEqualsToken | Kind::BarBarEqualsToken | Kind::AmpersandAmpersandEqualsToken
		);
		let is_useless = if is_target { self.is_given(left) } else { self.outcome(node).is_some() };
		if is_useless {
			self.note(node, None);
			return self.visit_quietly([left, right]);
		}
		self.visit_all(children(node));
	}
}
