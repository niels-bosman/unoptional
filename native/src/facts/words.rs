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
