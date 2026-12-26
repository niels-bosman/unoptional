use std::collections::HashMap;

use crate::evidence::{Judgement, Role};
use crate::facts::Key;
use crate::workspace::World;

const CALLERS_SHOWN: usize = 10;

pub type Suppressions = HashMap<(String, String), i64>;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Status {
	Fixable,
	Fixed,
	Manual,
	Warning,
	Suppressed,
	Elsewhere,
}

pub struct Finding {
	pub kind: &'static str,
	pub name: &'static str,
	pub owner: &'static str,
	pub file: String,
	pub line: usize,
	pub column: usize,
	pub callers: usize,
	pub passed_at: Vec<String>,
	pub never_passed: &'static str,
	pub needed_at: Vec<String>,
	pub types_from: Vec<String>,
	pub advice: String,
	pub status: Status,
}

impl Status {
	pub fn name(self) -> &'static str {
		match self {
			Status::Fixable => "fixable",
			Status::Fixed => "fixed",
			Status::Manual => "manual",
			Status::Warning => "warning",
			Status::Suppressed => "suppressed",
			Status::Elsewhere => "elsewhere",
		}
	}
}

pub struct Answer {
	pub findings: Vec<Finding>,
	pub files: usize,
}

fn line_and_column(text: &str, at: u32) -> Option<(usize, usize)> {
	let before = text.get(..at as usize)?;
	let line_start = before.rfind('\n').map_or(0, |at| at + 1);
	Some((before.matches('\n').count() + 1, before[line_start..].encode_utf16().count() + 1))
}

fn first_places(callers: &[Key], world: &World) -> Vec<String> {
	let mut places: Vec<(&str, &Key)> = callers.iter().map(|key| (world.files.name(key.file), key)).collect();
	places.sort_unstable_by_key(|(name, key)| (*name, key.pos));
	let written = places.iter().take(CALLERS_SHOWN).map(|(name, key)| {
		let file = world.workspace.relative(name);
		match line_and_column(world.files.text(key.file), key.pos) {
			Some((line, column)) => format!("{file}:{line}:{column}"),
			None => file.to_owned(),
		}
	});
	written.collect()
}

impl Finding {
	pub fn describe(judgement: &Judgement, world: &World) -> Finding {
		let candidate = judgement.candidate;
		let place = line_and_column(world.files.text(candidate.key.file), candidate.start);
		let (line, column) = place.expect("a candidate starts in its file");
		let kind = match candidate.role {
			Role::Parameter { .. } => "parameter",
			Role::Schema => "schema",
			Role::Property { .. } if judgement.is_only_markup => "prop",
			Role::Property { .. } => "field",
		};
		Finding {
			kind,
			name: candidate.name,
			owner: candidate.owner,
			file: world.workspace.relative(world.files.name(candidate.key.file)).to_owned(),
			line,
			column,
			callers: judgement.callers.len(),
			passed_at: first_places(&judgement.callers, world),
			never_passed: candidate.never_passed,
			needed_at: first_places(&judgement.needed_at, world),
			types_from: judgement.types_from.iter().map(|&name| name.to_owned()).collect(),
			advice: candidate.advice.clone(),
			status: match candidate.rewrites[..] {
				_ if !judgement.needed_at.is_empty() || !judgement.types_from.is_empty() => Status::Warning,
				[] => Status::Manual,
				_ => Status::Fixable,
			},
		}
	}
}

pub fn suppress(findings: &mut [Finding], suppressions: &Suppressions) {
	let mut left = suppressions.clone();
	for finding in findings.iter_mut().filter(|finding| finding.needed_at.is_empty()) {
		let accepted = left.get_mut(&(finding.file.clone(), finding.name.to_owned()));
		if let Some(count) = accepted.filter(|count| **count > 0) {
			*count -= 1;
			finding.status = Status::Suppressed;
		}
	}
}
