use tsrs_scanner::{is_identifier_part, is_identifier_start};

pub fn words_in(text: &'static str) -> impl Iterator<Item = &'static str> {
	let mut rest = text;
	std::iter::from_fn(move || {
		rest = &rest[rest.find(|c| is_identifier_start(c as u32))?..];
		let end = rest.find(|c| !is_identifier_part(c as u32)).unwrap_or(rest.len());
		let (word, after) = rest.split_at(end);
		rest = after;
		Some(word)
	})
}

pub fn words_outside_inline_code(text: &'static str) -> impl Iterator<Item = &'static str> {
	text.lines()
		.flat_map(|line| {
			let has_spans = line.matches('`').count() % 2 == 0 && !line.contains("${") && !line.contains("```");
			line.split(move |c| has_spans && c == '`').step_by(if has_spans { 2 } else { 1 })
		})
		.flat_map(words_in)
}
