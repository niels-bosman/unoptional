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

pub fn words_in_code_blocks(text: &'static str) -> impl Iterator<Item = &'static str> {
	const LANGUAGES: [&str; 9] = ["ts", "tsx", "js", "jsx", "typescript", "javascript", "vue", "svelte", "astro"];
	let mut is_code = false;
	text.lines()
		.filter(move |line| match line.trim_start().strip_prefix("```") {
			Some(language) => {
				is_code = !is_code && LANGUAGES.contains(&words_in(language).next().unwrap_or_default());
				false
			}
			None => is_code,
		})
		.flat_map(words_in)
}

pub fn components_shown_in_comments(text: &'static str) -> impl Iterator<Item = &'static str> {
	text.lines().filter_map(|line| {
		let line = line.trim_start();
		let comment = line.strip_prefix("//").or_else(|| line.strip_prefix('*'))?;
		let tag = comment.trim_start().strip_prefix('<')?;
		words_in(tag).next().filter(|name| tag.starts_with(name) && name.starts_with(|c: char| c.is_ascii_uppercase()))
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
