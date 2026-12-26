use tsrs_ast::Kind;

use crate::syntax::*;

pub type Span = (u32, u32);

#[derive(Clone, Copy)]
pub struct Layout(pub &'static str);

fn is_blank(text: &str) -> bool {
	text.chars().all(char::is_whitespace)
}

fn is_template(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::NoSubstitutionTemplateLiteral | Kind::TemplateHead | Kind::TemplateMiddle | Kind::TemplateTail
	)
}

impl Layout {
	pub fn between(self, (start, end): Span) -> &'static str {
		self.0.get(start as usize..end as usize).unwrap_or_default()
	}

	fn line_start(self, at: u32) -> u32 {
		self.between((0, at)).rfind('\n').map_or(0, |before| before as u32 + 1)
	}

	fn next_line(self, at: u32) -> u32 {
		let rest = &self.0[at as usize..];
		at + rest.find('\n').map_or(rest.len(), |end| end + 1) as u32
	}

	fn indent_at(self, at: u32) -> &'static str {
		let line = &self.0[self.line_start(at) as usize..];
		&line[..line.len() - line.trim_start_matches([' ', '\t']).len()]
	}

	pub fn has_comment(self, span: Span) -> bool {
		let text = self.between(span);
		text.contains("//") || text.contains("/*")
	}

	pub fn has_comment_beside(self, node: N, start: u32) -> bool {
		let end = end_of(node);
		self.has_comment((offset(node.pos()), start)) || self.has_comment((end, self.next_line(end)))
	}

	pub fn before(self, at: u32) -> char {
		self.between((0, at)).trim_end().chars().next_back().unwrap_or(';')
	}

	pub fn after(self, at: u32) -> char {
		self.0[at as usize..].trim_start().chars().next().unwrap_or(';')
	}

	pub fn trimmed(self, (start, end): Span) -> Span {
		let text = self.between((start, end));
		let from = start + (text.len() - text.trim_start().len()) as u32;
		(from.min(end), start + text.trim_end().len() as u32)
	}

	pub fn whole_lines(self, (start, end): Span, is_first: bool, is_last: bool) -> Span {
		let (mut from, mut to) = (self.line_start(start), self.next_line(end));
		if !is_blank(self.between((from, start))) || !is_blank(self.between((end, to))) {
			let rest = &self.0[end as usize..];
			return (start, end + (rest.len() - rest.trim_start_matches([' ', '\t']).len()) as u32);
		}
		let is_empty_before = |at: u32| at > 0 && is_blank(self.between((self.line_start(at - 1), at)));
		while (is_first || is_empty_before(from)) && !is_last && self.is_empty_line(to) {
			to = self.next_line(to);
		}
		while is_last && is_empty_before(from) {
			from = self.line_start(from - 1);
		}
		(from, to)
	}

	fn is_empty_line(self, at: u32) -> bool {
		(at as usize) < self.0.len() && is_blank(self.between((at, self.next_line(at))))
	}

	pub fn dedents(self, kept: Span, around: u32, nodes: &[N]) -> Vec<Span> {
		let mut texts: Vec<Span> = Vec::new();
		for &node in nodes {
			walk(node, &mut |node| texts.extend(is_template(node).then(|| (offset(node.pos()), end_of(node)))));
		}
		let is_code = |line: u32| !texts.iter().any(|&(start, end)| start < line && line < end);
		let lines: Vec<u32> = std::iter::successors(Some(self.next_line(kept.0)), |&line| Some(self.next_line(line)))
			.take_while(|&line| line < kept.1)
			.filter(|&line| is_code(line) && !self.is_empty_line(line))
			.collect();
		let hung = self.hung_indent_at(kept.0);
		let starts_with = |line: u32, indent: &str| self.0[line as usize..].starts_with(indent);
		let is_hung = lines.iter().all(|&line| starts_with(line, &hung));
		let inner = if is_hung { hung.as_str() } else { self.indent_at(kept.0) };
		let extra = inner.strip_prefix(self.indent_at(around)).unwrap_or_default();
		let is_too_deep = |line: &u32| !extra.is_empty() && starts_with(*line, extra);
		lines.into_iter().filter(is_too_deep).map(|line| (line, line + extra.len() as u32)).collect()
	}

	fn hung_indent_at(self, at: u32) -> String {
		let indent = self.indent_at(at);
		let leads = matches!(self.between((self.line_start(at), at)).trim(), "?" | ":");
		let step = if indent.contains('\t') { "\t" } else { "  " };
		format!("{indent}{}", if leads { step } else { "" })
	}
}
