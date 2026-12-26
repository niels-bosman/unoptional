use tsrs_ast::{Kind, SourceFile};
use tsrs_core::P;

use super::given::{bare_of, operands, skips_in};
use super::layout::{Layout, Span};
use crate::syntax::*;

pub struct Cut {
	pub blanks: Vec<Span>,
	pub gaps: Vec<Span>,
}

pub struct Scissors {
	pub file: P<SourceFile>,
	pub layout: Layout,
}

pub const JOINS_LINES: [char; 6] = ['(', '[', '`', '/', '+', '-'];

fn needs_no_parentheses(value: N) -> bool {
	matches!(
		value.kind(),
		Kind::Identifier
			| Kind::PropertyAccessExpression
			| Kind::ElementAccessExpression
			| Kind::CallExpression
			| Kind::StringLiteral
			| Kind::ThisKeyword
	)
}

fn is_choice_between_comparisons(around: N, kept: N) -> bool {
	let is_choice = |operator| matches!(operator, Kind::AmpersandAmpersandToken | Kind::BarBarToken);
	let compares = |operator| {
		matches!(
			operator,
			Kind::EqualsEqualsToken
				| Kind::EqualsEqualsEqualsToken
				| Kind::ExclamationEqualsToken
				| Kind::ExclamationEqualsEqualsToken
		)
	};
	around.parent().and_then(operands).is_some_and(|(operator, ..)| is_choice(operator))
		&& operands(kept).is_some_and(|(operator, ..)| compares(operator))
}

fn needs_no_parentheses_in(around: N, value: N) -> bool {
	let is_list = operands(value).is_some_and(|(operator, ..)| operator == Kind::CommaToken);
	is(around, Kind::JsxExpression) && !is_list
}

fn is_jsx_child(around: N) -> bool {
	is(around, Kind::JsxExpression)
		&& around.parent().is_some_and(|parent| matches!(parent.kind(), Kind::JsxElement | Kind::JsxFragment))
}

fn is_jsx(value: N) -> bool {
	matches!(value.kind(), Kind::JsxElement | Kind::JsxFragment | Kind::JsxSelfClosingElement)
}

fn means_more_at_start(value: N) -> bool {
	matches!(value.kind(), Kind::ObjectLiteralExpression | Kind::FunctionExpression | Kind::ClassExpression)
		|| children(value)
			.first()
			.is_some_and(|&first| offset(first.pos()) == offset(value.pos()) && means_more_at_start(first))
}

impl Scissors {
	pub fn start(&self, node: N) -> u32 {
		start_of(node, self.file)
	}

	pub fn cut(&self, blanks: Vec<Span>, gaps: Vec<Span>) -> Option<Cut> {
		let has_comment = blanks.iter().chain(&gaps).any(|&span| self.layout.has_comment(span));
		(!has_comment).then_some(Cut { blanks, gaps })
	}

	pub fn span(&self, start: u32, end: u32) -> Option<Cut> {
		self.cut(vec![(start, end)], vec![(start, end)])
	}

	pub fn keep(&self, node: N, kept: N) -> Option<Cut> {
		let (start, end, from, to) = (self.start(node), end_of(node), self.start(kept), end_of(kept));
		let around = node.parent()?;
		if self.changes_receiver(around, kept) || !self.can_start_with(kept, node) {
			return None;
		}
		let blanks = vec![(start, from), (to, end)];
		let bare = bare_of(kept);
		let whole = |node: N| (self.start(node), end_of(node));
		let (outer, inner) = if is_jsx(bare) && is_jsx_child(around) || self.can_lose_parentheses(around, bare) {
			(whole(around), whole(bare))
		} else if needs_no_parentheses_in(around, bare) {
			(whole(node), whole(bare))
		} else {
			(whole(node), whole(kept))
		};
		let mut gaps = vec![(outer.0, inner.0), (inner.1, outer.1)];
		gaps.extend(self.layout.dedents(inner, outer.0, &[bare]));
		self.cut(blanks, gaps)
	}

	fn changes_receiver(&self, around: N, kept: N) -> bool {
		let called = around.parent().filter(|_| is(around, Kind::ParenthesizedExpression));
		let is_called = called.is_some_and(|call| {
			matches!(call.kind(), Kind::CallExpression | Kind::TaggedTemplateExpression)
				&& self.start(call) == self.start(around)
		});
		is_called && matches!(bare_of(kept).kind(), Kind::PropertyAccessExpression | Kind::ElementAccessExpression)
	}

	fn can_start_with(&self, kept: N, node: N) -> bool {
		let start = self.start(node);
		let begins_here =
			|around: &N| self.start(*around) == start && !matches!(around.kind(), Kind::Block | Kind::SourceFile);
		let first =
			std::iter::successors(Some(node), |first| first.parent().filter(begins_here)).last().unwrap_or(node);
		let is_statement = is(first, Kind::ExpressionStatement);
		let is_body =
			first.parent().is_some_and(|around| matches!(around.kind(), Kind::ArrowFunction | Kind::ExportAssignment));
		let joins = JOINS_LINES.contains(&self.layout.after(self.start(kept))) && !self.is_closed_before(start);
		!(is_statement && joins || (is_statement || is_body) && means_more_at_start(kept))
	}

	fn can_lose_parentheses(&self, around: N, kept: N) -> bool {
		let before = self.layout.0[..self.start(around) as usize].chars().next_back();
		is(around, Kind::ParenthesizedExpression)
			&& (needs_no_parentheses(kept) || is_choice_between_comparisons(around, kept))
			&& skips_in(kept).is_empty()
			&& !around.parent().is_some_and(|parent| is(parent, Kind::NewExpression))
			&& !before.is_some_and(|before| before.is_alphanumeric() || matches!(before, '_' | '$'))
	}

	pub fn is_closed_before(&self, at: u32) -> bool {
		matches!(self.layout.before(at), ';' | '{' | '}' | ':')
	}
}
