use crate::workspace::{Workspace, folder_of};

pub const ANY_PATH: &str = "**";

const SCRIPT_ENDINGS: [(&str, &str); 4] = [(".js", ".ts"), (".jsx", ".tsx"), (".mjs", ".mts"), (".cjs", ".cts")];

const SYNTAX_THAT_MATCHES_ANYTHING_HERE: [&str; 7] = ["!(", "*(", "+(", "?(", "@(", "[[:", ".."];

fn matches_class(class: &[u8], byte: u8) -> bool {
	let (is_negated, class) = match class {
		[b'!' | b'^', rest @ ..] => (true, rest),
		_ => (false, class),
	};
	let mut at = 0;
	let mut is_found = false;
	while at < class.len() {
		if at + 2 < class.len() && class[at + 1] == b'-' {
			is_found |= (class[at]..=class[at + 2]).contains(&byte);
			at += 3;
		} else {
			is_found |= class[at] == byte;
			at += 1;
		}
	}
	is_found != is_negated
}

fn matches(pattern: &[u8], text: &[u8]) -> bool {
	match pattern {
		[] => text.is_empty(),
		[b'*', b'*', b'/', b'*', b'*', ..] => matches(&pattern[3..], text),
		[b'*', b'*', b'/', rest @ ..] => {
			matches(rest, text) || (0..text.len()).any(|at| text[at] == b'/' && matches(rest, &text[at + 1..]))
		}
		[b'*', b'*', rest @ ..] => (0..=text.len()).any(|at| matches(rest, &text[at..])),
		[b'*', rest @ ..] => {
			let end = text.iter().position(|&byte| byte == b'/').unwrap_or(text.len());
			(0..=end).any(|at| matches(rest, &text[at..]))
		}
		[b'?', rest @ ..] => text.first().is_some_and(|&byte| byte != b'/') && matches(rest, &text[1..]),
		[b'[', rest @ ..] if rest.contains(&b']') => {
			let end = rest.iter().position(|&byte| byte == b']').unwrap_or(0);
			text.first().is_some_and(|&byte| {
				byte != b'/'
					&& [byte.to_ascii_lowercase(), byte.to_ascii_uppercase()]
						.iter()
						.any(|&byte| matches_class(&rest[..end], byte))
			}) && matches(&rest[end + 1..], &text[1..])
		}
		[first, rest @ ..] => {
			text.first().is_some_and(|byte| byte.eq_ignore_ascii_case(first)) && matches(rest, &text[1..])
		}
	}
}

fn expand(pattern: &str) -> Vec<String> {
	let Some(start) = pattern.find('{') else { return vec![pattern.to_owned()] };
	let mut depth = 0;
	let mut cuts = vec![start];
	for (at, c) in pattern[start..].char_indices() {
		match c {
			'{' => depth += 1,
			'}' => depth -= 1,
			',' if depth == 1 => cuts.push(start + at),
			_ => {}
		}
		if depth == 0 {
			cuts.push(start + at);
			break;
		}
	}
	if depth != 0 || cuts.len() < 3 {
		return vec![pattern.to_owned()];
	}
	let (head, tail) = (&pattern[..start], &pattern[cuts[cuts.len() - 1] + 1..]);
	let choices = cuts.windows(2).map(|cut| &pattern[cut[0] + 1..cut[1]]);
	choices.flat_map(|choice| expand(&format!("{head}{choice}{tail}"))).collect()
}

fn locate<'a>(path: &'a str, folder: &'a str) -> (Option<&'a str>, &'a str) {
	let (mut rest, mut around) = (path, None);
	loop {
		if let Some(shorter) = rest.strip_prefix("./") {
			(rest, around) = (shorter, around.or(Some(folder)));
		} else if let Some(shorter) = rest.strip_prefix("../") {
			(rest, around) = (shorter, Some(folder_of(around.unwrap_or(folder))));
		} else {
			return (around, if around.is_some() { rest } else { without_alias(rest) });
		}
	}
}

fn without_alias(path: &str) -> &str {
	let folder = path.strip_prefix(['@', '#', '~', '$']).filter(|rest| !rest.starts_with('('));
	folder.unwrap_or(path).trim_start_matches('/')
}

fn patterns_for(path: &str) -> Vec<String> {
	let as_script = SCRIPT_ENDINGS.iter().find_map(|(js, ts)| Some(format!("{}{ts}", path.strip_suffix(js)?)));
	let endings = ["", ".*", "/**"].iter().map(|ending| format!("{path}{ending}"));
	endings.chain(as_script).flat_map(|pattern| expand(&pattern)).collect()
}

pub fn sources_matching(path: &str, folder: &str, workspace: &Workspace) -> impl Iterator<Item = &'static str> {
	let (around, relative) = locate(path, folder);
	let is_anything = SYNTAX_THAT_MATCHES_ANYTHING_HERE.iter().any(|syntax| relative.contains(syntax));
	let around = around.filter(|_| !relative.contains("..")).map(|folder| format!("{folder}/"));
	let is_plain = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'/');
	let plain = relative.bytes().take_while(|&byte| is_plain(byte)).count();
	let folders = relative[..plain].rfind('/').map_or(0, |last| last + 1);
	let start = format!("/{}", &relative[..folders]);
	let patterns = patterns_for(&if around.is_some() { relative.to_owned() } else { format!("**/{relative}") });
	workspace.sources.iter().copied().filter(move |file| {
		let Some(rest) = file.strip_prefix(around.as_deref().unwrap_or("")) else { return false };
		file.contains(&start)
			&& (is_anything || patterns.iter().any(|pattern| matches(pattern.as_bytes(), rest.as_bytes())))
	})
}
