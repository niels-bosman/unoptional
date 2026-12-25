use tsrs_ast::Diagnostic;
use tsrs_compiler::diagnosticwriter::{diagnostic_loc, diagnostic_message_chain};
use tsrs_core::P;

use crate::facts::FileId;
use crate::syntax::offset;

const TYPE_IS_TOO_DEEP: i32 = 2589;
const PROPERTIES_ARE_MISSING: i32 = 2739;
const FUNCTION_IS_ALWAYS_DEFINED: i32 = 2774;
const FIRST_OF_THE_PROPERTIES: &str = "Types of property '";
const IS_NEVER_USED: [i32; 2] = [6133, 6196];

pub type Identity = (u32, i32, String);

#[derive(Clone, Copy)]
pub struct Spot {
	pub file: Option<FileId>,
	pub position: u32,
}

#[derive(Clone)]
pub struct Problem {
	pub identity: Identity,
	pub spot: Spot,
	pub places: Vec<Spot>,
	pub names: Vec<String>,
	pub missing: Vec<String>,
}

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

fn listed(message: &str) -> impl Iterator<Item = &str> {
	let is_listed = |c: char| is_name(c) || c == ',' || c == ' ';
	let listed = message
		.match_indices("': ")
		.map(|(at, mark)| &message[at + mark.len()..])
		.map(|rest| &rest[..rest.find(|c| !is_listed(c)).unwrap_or(rest.len())])
		.find(|listed| !listed.is_empty());
	listed.into_iter().flat_map(|listed| listed.split(", ")).filter(|name| !name.is_empty())
}

fn names_in(message: &str) -> Vec<String> {
	let names = quoted(message).flat_map(|name| name.split('.')).filter(|name| !name.is_empty());
	names.chain(listed(message)).map(str::to_owned).collect()
}

fn missing_in(error: P<Diagnostic>) -> Vec<String> {
	let is_list = error.code() == PROPERTIES_ARE_MISSING;
	let mut missing = if is_list { listed(&error.localize()).map(str::to_owned).collect() } else { Vec::new() };
	for part in diagnostic_message_chain(error) {
		missing.extend(missing_in(part));
	}
	missing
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

pub fn is_too_deep(problem: &Problem) -> bool {
	problem.identity.1 == TYPE_IS_TOO_DEEP
}

pub fn is_unused(problem: &Problem) -> bool {
	IS_NEVER_USED.contains(&problem.identity.1)
}

pub fn may_hide_others(problem: &Problem) -> bool {
	problem.identity.2.contains(FIRST_OF_THE_PROPERTIES)
}

fn name_at(error: P<Diagnostic>) -> Option<String> {
	let (file, span) = (error.file()?, diagnostic_loc(error));
	let text = file.get().text().get(offset(span.pos()) as usize..offset(span.end()) as usize)?;
	text.rsplit('.').next().map(str::to_owned)
}

pub fn problem_of(error: P<Diagnostic>, id_of: impl Fn(&str) -> Option<FileId>) -> Problem {
	let spot_of = |error: P<Diagnostic>| Spot {
		file: error.file().and_then(|file| id_of(file.get().file_name())),
		position: offset(diagnostic_loc(error).pos()),
	};
	let related = error.related_information().iter().copied();
	let spot = spot_of(error);
	let tested = Some(error).filter(|error| error.code() == FUNCTION_IS_ALWAYS_DEFINED).and_then(name_at);
	Problem {
		identity: (spot.position, error.code(), message_of(error)),
		spot,
		places: std::iter::once(error).chain(related).map(spot_of).collect(),
		names: names_of(error).into_iter().chain(tested).collect(),
		missing: missing_in(error),
	}
}
