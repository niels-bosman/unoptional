use crate::disk::read_early;
use crate::workspace::is_declaration_file;

fn lines(text: &str) -> impl Iterator<Item = &str> {
	text.lines().map(str::trim_start)
}

fn after_word<'a>(text: &'a str, word: &str) -> Option<&'a str> {
	let rest = text.strip_prefix(word)?;
	let continues = rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_');
	(!continues).then_some(rest)
}

fn is_module(text: &str) -> bool {
	lines(text).any(|line| {
		after_word(line, "export").is_some()
			|| after_word(line, "import").is_some_and(|rest| !rest.trim_start().starts_with(['.', '(']))
	})
}

fn declares_something(text: &str) -> bool {
	const KEYWORDS: [&str; 11] =
		["class", "const", "enum", "function", "interface", "let", "module", "namespace", "type", "using", "var"];
	lines(text).any(|line| {
		let mut rest = line;
		while let Some(after) = ["declare", "abstract", "async"]
			.iter()
			.find_map(|word| rest.strip_prefix(word).filter(|after| after.starts_with(char::is_whitespace)))
		{
			rest = after.trim_start();
		}
		KEYWORDS.iter().any(|word| after_word(rest, word).is_some())
	})
}

fn declares_for_others(text: &str) -> bool {
	text.match_indices("declare").any(|(at, word)| {
		let is_word = !text[..at].ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_');
		let rest = &text[at + word.len()..];
		let name = rest.trim_start();
		is_word
			&& rest.starts_with(char::is_whitespace)
			&& (after_word(name, "global").is_some() || after_word(name, "module").is_some())
	})
}

pub(super) fn is_global(file: &str) -> bool {
	is_declaration_file(file) || {
		let text = read_early(file).unwrap_or_default();
		declares_for_others(&text) || (!is_module(&text) && declares_something(&text))
	}
}
