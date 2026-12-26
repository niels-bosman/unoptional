use tsrs_ast::{Kind, NodeFlags};

use super::cut::{Cut, JOINS_LINES, Scissors};
use crate::syntax::*;

pub fn siblings_of(statement: N) -> Option<&'static [N]> {
	let around = statement.parent()?;
	let holds_statements =
		matches!(around.kind(), Kind::Block | Kind::SourceFile | Kind::CaseClause | Kind::DefaultClause);
	holds_statements.then(|| around.statements())
}

fn leaves(statement: N) -> bool {
	match statement.kind() {
		Kind::Block => statement.statements().last().is_some_and(|&last| leaves(last)),
		Kind::IfStatement => {
			let choice = statement.as_if_statement();
			leaves(choice.then_statement) && choice.else_statement.is_some_and(leaves)
		}
		kind => matches!(
			kind,
			Kind::ReturnStatement | Kind::ThrowStatement | Kind::ContinueStatement | Kind::BreakStatement
		),
	}
}

fn names_declared_in(block: N) -> Vec<&'static str> {
	let names_in = |&statement: &N| {
		if is(statement, Kind::VariableStatement) {
			let list = statement.as_variable_statement().declaration_list.as_variable_declaration_list();
			return list.declarations.nodes().iter().flat_map(|&declaration| names_declared_by(declaration)).collect();
		}
		if is_declaration(statement) { names_declared_by(statement) } else { Vec::new() }
	};
	block.statements().iter().flat_map(names_in).collect()
}

fn disposes(block: N) -> bool {
	let mut lists = block.statements().iter().filter(|&&statement| is(statement, Kind::VariableStatement));
	lists.any(|list| list.as_variable_statement().declaration_list.flags().intersects(NodeFlags::Using))
}

fn may_mix_up_names(block: N) -> bool {
	let names = names_declared_in(block);
	let scope = ancestors(block).find(|&around| is_function(around) || is(around, Kind::SourceFile));
	let mut is_used_outside = false;
	if let Some(scope) = scope.filter(|_| !names.is_empty()) {
		walk(scope, &mut |node| {
			let is_outside = end_of(node) <= offset(block.pos()) || offset(node.pos()) >= end_of(block);
			is_used_outside |= is(node, Kind::Identifier) && is_outside && names.contains(&node.text());
		});
	}
	is_used_outside
}

impl Scissors {
	pub fn statement(&self, node: N, kept: Option<N>) -> Option<Cut> {
		let (start, end) = (self.start(node), end_of(node));
		if self.layout.has_comment_beside(node, start) {
			return None;
		}
		let around = node.parent()?;
		if is(around, Kind::IfStatement) {
			let then = around.as_if_statement().then_statement;
			return match kept {
				_ if then == node => None,
				None => self.span(end_of(then), end),
				Some(kept) => {
					let spans = vec![(start, self.start(kept)), (end_of(kept), end)];
					self.cut(spans.clone(), spans)
				}
			};
		}
		let siblings = siblings_of(node)?;
		let is_first = siblings.first() == Some(&node) && !is(around, Kind::SourceFile);
		let is_last = siblings.last() == Some(&node) && !is(around, Kind::SourceFile);
		let kept = kept.filter(|kept| !is(*kept, Kind::Block) || !kept.statements().is_empty());
		let Some(kept) = kept else {
			let is_joined = JOINS_LINES.contains(&self.layout.after(end)) && !self.is_closed_before(start);
			if siblings.len() == 1 || is_joined {
				return None;
			}
			return self.cut(vec![(start, end)], vec![self.layout.whole_lines((start, end), is_first, is_last)]);
		};
		if (leaves(kept) && !is_last) || (is(kept, Kind::Block) && (may_mix_up_names(kept) || disposes(kept))) {
			return None;
		}
		let inner = if is(kept, Kind::Block) {
			(self.start(kept) + 1, end_of(kept) - 1)
		} else {
			(self.start(kept), end_of(kept))
		};
		let shown = self.layout.trimmed(inner);
		if JOINS_LINES.contains(&self.layout.after(shown.0)) && !self.is_closed_before(start)
			|| JOINS_LINES.contains(&self.layout.after(end)) && !self.is_closed_before(shown.1)
		{
			return None;
		}
		let mut gaps = vec![(start, shown.0), (shown.1, end)];
		gaps.extend(self.layout.dedents(shown, start, &[kept]));
		self.cut(vec![(start, inner.0), (inner.1, end)], gaps)
	}
}
