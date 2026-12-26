use std::cmp::Reverse;
use std::collections::BTreeMap;

use crate::check::is_covered;
use crate::confirm::Confirm;
use crate::evidence::{Candidate, Judgement, Rewrite, Role};
use crate::facts::{FileId, Key, Set};
use crate::finding::{Checks, Finding, Place, Status, describe_place, read_place};
use crate::protocol::Settings;
use crate::useless::{Useless, find_useless};
use crate::workspace::World;

struct Change<'a> {
	start: usize,
	end: usize,
	text: &'a str,
}

fn changes_in<'a>(edits: &[(&Candidate, &'a Rewrite)]) -> Vec<Change<'a>> {
	let mut done = 0;
	let mut changes = Vec::new();
	for (candidate, rewrite) in edits {
		let (start, end) = (rewrite.edit.start as usize, rewrite.edit.end as usize);
		let may_overlap = matches!(candidate.role, Role::Check) && end > done;
		if start >= done || may_overlap {
			changes.push(Change { start: start.max(done), end, text: &rewrite.text });
			done = end;
		}
	}
	changes
}

fn moved(at: usize, changes: &[Change]) -> Option<usize> {
	let mut now = at;
	for change in changes.iter().filter(|change| change.start < at) {
		if change.end > at {
			return None;
		}
		now = now + change.text.len() - (change.end - change.start);
	}
	Some(now)
}

struct Rewritten {
	name: &'static str,
	stored: String,
	left: Vec<String>,
}

fn rewrite(id: FileId, candidates: &[&Candidate], left: &[Place], world: &World) -> Result<Rewritten, String> {
	let file = world.files.name(id);
	let changed = || {
		format!(
			"{} changed during the check, or is not UTF-8. Stopped before writing. Run the command again.",
			world.workspace.relative(file)
		)
	};
	let bytes = std::fs::read(file).map_err(|_| changed())?;
	let stored = String::from_utf8(bytes).map_err(|_| changed())?;
	let text = stored.strip_prefix('\u{feff}').unwrap_or(&stored);
	let mut edits: Vec<(&Candidate, &Rewrite)> =
		candidates.iter().flat_map(|candidate| candidate.rewrites.iter().map(move |edit| (*candidate, edit))).collect();
	let is_as_checked = edits.iter().all(|(candidate, rewrite)| {
		text.get(candidate.start as usize..rewrite.edit.end as usize).unwrap_or_default() == rewrite.declaration
	});
	if !is_as_checked {
		return Err(changed());
	}
	edits.sort_by_key(|(_, rewrite)| (rewrite.edit.start, Reverse(rewrite.edit.end)));
	let changes = changes_in(&edits);
	let mut result = String::new();
	let mut done = 0;
	for change in &changes {
		result.push_str(&text[done..change.start]);
		result.push_str(change.text);
		done = change.end;
	}
	result.push_str(&text[done..]);
	let own = left.iter().filter(|(file, _)| *file == id);
	let own = own.filter_map(|&(_, at)| describe_place(world, file, &result, moved(at as usize, &changes)? as u32));
	let left = own.collect();
	Ok(Rewritten { name: file, stored: stored[..stored.len() - text.len()].to_owned() + &result, left })
}

fn apply_fixes(candidates: &[&'static Candidate], left: &[Place], world: &World) -> Result<Vec<String>, String> {
	let mut by_file: BTreeMap<FileId, Vec<&Candidate>> = BTreeMap::new();
	for candidate in candidates {
		by_file.entry(candidate.key.file).or_default().push(candidate);
	}
	let files = by_file.iter().map(|(&file, own)| rewrite(file, own, left, world));
	let files = files.collect::<Result<Vec<_>, String>>()?;
	for Rewritten { name, stored, .. } in &files {
		std::fs::write(name, stored).map_err(|error| format!("{name}: {error}"))?;
	}
	let untouched = left.iter().filter(|(file, _)| !by_file.contains_key(file));
	let untouched =
		untouched.filter_map(|&(file, at)| describe_place(world, world.files.name(file), world.files.text(file), at));
	let mut left: Vec<String> = untouched.collect();
	left.extend(files.into_iter().flat_map(|file| file.left));
	left.sort_unstable();
	left.dedup();
	Ok(left)
}

pub fn fix(
	confirm: &Confirm,
	settings: &Settings,
	reported: &[&'static Judgement],
	findings: &mut [Finding],
	paths: &[String],
) -> Result<Checks, String> {
	let world = &confirm.crew.world;
	let found = reported.iter().zip(findings.iter());
	let fixable = found.filter(|(_, finding)| finding.status == Status::Fixable);
	let wanted: Vec<&'static Judgement> = fixable.map(|(judgement, _)| *judgement).collect();
	let fixed = if wanted.len() == reported.len() { wanted } else { confirm.confirm(&wanted) };
	let mut changes: Vec<&'static Candidate> = fixed.iter().map(|judgement| judgement.candidate).collect();
	let is_asked = |file: FileId| is_covered(world.files.name(file), paths);
	let Useless { removals, mut left } = find_useless(confirm, settings, &changes, &is_asked);
	left.extend(settings.checks_left.iter().filter_map(|place| read_place(world, place)));
	let removed = removals.len();
	changes.extend(removals);
	let left = apply_fixes(&changes, &left, world)?;
	let fixed: Set<Key> = fixed.iter().map(|judgement| judgement.candidate.key).collect();
	for (judgement, finding) in reported.iter().zip(findings) {
		if finding.status == Status::Fixable {
			let is_fixed = fixed.contains(&judgement.candidate.key);
			finding.status = if is_fixed { Status::Fixed } else { Status::Manual };
		}
	}
	Ok(Checks { removed, left })
}
