use tsrs_ast::Diagnostic;
use tsrs_compiler::diagnosticwriter::{diagnostic_loc, diagnostic_message_chain};
use tsrs_core::P;

use crate::facts::FileId;
use crate::syntax::offset;

const TYPE_IS_TOO_DEEP: i32 = 2589;

#[derive(Clone, Copy)]
pub struct Spot {
	pub file: Option<FileId>,
	pub position: u32,
}

pub struct Problem {
	pub spot: Spot,
	pub places: Vec<Spot>,
	pub names: Vec<String>,
}

pub type Identity = (u32, i32, String);

fn is_name(c: char) -> bool {
	c.is_ascii_alphanumeric() || c == '_' || c == '$'
}

fn quoted(message: &str) -> impl Iterator<Item = &str> {
	let mut rest = message;
	std::iter::from_fn(move || {
		loop {
			let start = rest.find('\'')? + 1;
			rest = &rest[start..];
			let end = rest.find(|c| !is_name(c) && c != '.')?;
			if end > 0 && rest[end..].starts_with('\'') {
				let found = &rest[..end];
				rest = &rest[end + 1..];
				return Some(found);
			}
		}
	})
}

fn names_in(message: &str) -> Vec<String> {
	let is_listed = |c: char| is_name(c) || c == ',' || c == ' ';
	let listed = message
		.match_indices("': ")
		.map(|(at, mark)| &message[at + mark.len()..])
		.map(|rest| &rest[..rest.find(|c| !is_listed(c)).unwrap_or(rest.len())])
		.find(|listed| !listed.is_empty())
		.unwrap_or("");
	let names = quoted(message).flat_map(|name| name.split('.')).chain(listed.split(", "));
	names.filter(|name| !name.is_empty()).map(str::to_owned).collect()
}

fn names_of(error: P<Diagnostic>) -> Vec<String> {
	let mut names = names_in(&error.localize());
	for part in diagnostic_message_chain(error) {
		names.extend(names_of(part));
	}
	names
}

fn message_of(error: P<Diagnostic>) -> String {
	let mut message = error.localize().to_string();
	for part in diagnostic_message_chain(error) {
		message += &message_of(part);
	}
	message
}

pub fn is_too_deep(error: P<Diagnostic>) -> bool {
	error.code() == TYPE_IS_TOO_DEEP
}

pub fn identity_of(error: P<Diagnostic>) -> Identity {
	(offset(diagnostic_loc(error).pos()), error.code(), message_of(error))
}

pub fn problem_of(error: P<Diagnostic>, id_of: impl Fn(&str) -> Option<FileId>) -> Problem {
	let spot_of = |error: P<Diagnostic>| Spot {
		file: error.file().and_then(|file| id_of(file.get().file_name())),
		position: offset(diagnostic_loc(error).pos()),
	};
	let related = error.related_information().iter().copied();
	Problem {
		spot: spot_of(error),
		places: std::iter::once(error).chain(related).map(spot_of).collect(),
		names: names_of(error),
	}
}
