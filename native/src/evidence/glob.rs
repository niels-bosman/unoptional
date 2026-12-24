use crate::workspace::Workspace;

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
		[b'*', b'*', b'/', rest @ ..] => {
			matches(rest, text) || (0..text.len()).any(|at| text[at] == b'/' && matches(rest, &text[at + 1..]))
		}
		[b'*', b'*'] => true,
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

fn relative_part(path: &str) -> &str {
	let mut rest = path;
	loop {
		let next = ["../", "./", "@/", "~/", "/"].iter().find_map(|prefix| rest.strip_prefix(prefix));
		match next {
			Some(shorter) => rest = shorter,
			None => return rest,
		}
	}
}

pub fn sources_matching(path: &str, workspace: &Workspace) -> impl Iterator<Item = &'static str> {
	let relative = relative_part(path);
	let is_plain = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'/');
	let plain = relative.bytes().take_while(|&byte| is_plain(byte)).count();
	let folders = relative[..plain].rfind('/').map_or(0, |last| last + 1);
	let start = format!("/{}", &relative[..folders]);
	let is_anything = SYNTAX_THAT_MATCHES_ANYTHING_HERE.iter().any(|syntax| relative.contains(syntax));
	let patterns: Vec<String> =
		["", ".*", "/**"].iter().flat_map(|ending| expand(&format!("**/{relative}{ending}"))).collect();
	workspace.sources.iter().copied().filter(move |file| {
		file.contains(&start)
			&& (is_anything || patterns.iter().any(|pattern| matches(pattern.as_bytes(), file.as_bytes())))
	})
}
