use super::survey::Survey;
use crate::syntax::*;
use crate::workspace::{Files, is_java_script};

pub fn is_unverifiable(survey: &Survey, files: &Files) -> bool {
	let is_unchecked_line = |line: &str| {
		let line = line.trim_start();
		let comment = line.strip_prefix("//").or_else(|| line.strip_prefix("/*"));
		comment.is_some_and(|comment| comment.trim_start().starts_with("@ts-nocheck"))
	};
	let text = files.text(survey.id);
	is_java_script(files.name(survey.id)) || (text.contains("@ts-nocheck") && text.lines().any(is_unchecked_line))
}

pub fn silenced_lines(text: &str) -> Vec<(u32, u32)> {
	let mut lines = Vec::new();
	let mut from = 0;
	while let Some(at) = text[from..].find("@ts-") {
		let at = from + at;
		let rest = &text[at..];
		from = at + 4;
		if !rest.starts_with("@ts-ignore") && !rest.starts_with("@ts-expect-error") {
			continue;
		}
		let Some(length) = rest.find('\n') else { break };
		let start = at + length + 1;
		let end = text[start..].find('\n').map_or(text.len(), |length| start + length);
		lines.push((start as u32, end as u32));
		from = end;
	}
	lines
}

pub fn is_silenced(literal: N, survey: &Survey, lines: &[(u32, u32)]) -> bool {
	let Some(start) = original_start(literal, survey.file) else { return false };
	let end = start + end_of(literal) - start_of(literal, survey.file);
	lines.iter().any(|&(line_start, line_end)| start < line_end && end > line_start)
}
