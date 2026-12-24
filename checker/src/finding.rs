use std::collections::HashMap;

use crate::evidence::{Judgement, Role};
use crate::workspace::World;

pub type Suppressions = HashMap<(String, String), i64>;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Status {
	Fixable,
	Fixed,
	Manual,
	Suppressed,
	Elsewhere,
}

pub struct Finding {
	pub kind: &'static str,
	pub name: &'static str,
	pub file: String,
	pub line: usize,
	pub column: usize,
	pub callers: usize,
	pub advice: String,
	pub status: Status,
}

impl Status {
	pub fn name(self) -> &'static str {
		match self {
			Status::Fixable => "fixable",
			Status::Fixed => "fixed",
			Status::Manual => "manual",
			Status::Suppressed => "suppressed",
			Status::Elsewhere => "elsewhere",
		}
	}
}

impl Finding {
	pub fn describe(judgement: &Judgement, world: &World) -> Finding {
		let candidate = judgement.candidate;
		let before = &world.files.text(candidate.key.file)[..candidate.start as usize];
		let line_start = before.rfind('\n').map_or(0, |at| at + 1);
		let kind = match candidate.role {
			Role::Parameter { .. } => "parameter",
			Role::Schema => "schema",
			Role::Property { .. } if judgement.is_only_markup => "prop",
			Role::Property { .. } => "field",
		};
		Finding {
			kind,
			name: candidate.name,
			file: world.workspace.relative(world.files.name(candidate.key.file)).to_owned(),
			line: before.matches('\n').count() + 1,
			column: before[line_start..].encode_utf16().count() + 1,
			callers: judgement.callers,
			advice: candidate.advice.clone(),
			status: if candidate.rewrites.is_empty() { Status::Manual } else { Status::Fixable },
		}
	}
}

pub fn suppress(findings: &mut [Finding], suppressions: &Suppressions) {
	let mut left = suppressions.clone();
	for finding in findings {
		let accepted = left.get_mut(&(finding.file.clone(), finding.name.to_owned()));
		if let Some(count) = accepted.filter(|count| **count > 0) {
			*count -= 1;
			finding.status = Status::Suppressed;
		}
	}
}
