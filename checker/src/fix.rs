use std::collections::BTreeMap;

use crate::evidence::{Candidate, Rewrite};
use crate::facts::FileId;
use crate::workspace::World;

fn rewrite(file: &str, candidates: &[&Candidate], world: &World) -> Result<String, String> {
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
	edits.sort_by_key(|(_, rewrite)| rewrite.edit.start);
	let mut result = stored[..stored.len() - text.len()].to_owned();
	let mut done = 0;
	for (_, rewrite) in edits {
		let (start, end) = (rewrite.edit.start as usize, rewrite.edit.end as usize);
		let is_inside_removed_part = start < done;
		if !is_inside_removed_part {
			result.push_str(&text[done..start]);
			result.push_str(&rewrite.text);
			done = end;
		}
	}
	Ok(result + &text[done..])
}

pub fn apply_fixes(candidates: &[&'static Candidate], world: &World) -> Result<(), String> {
	let mut by_file: BTreeMap<FileId, Vec<&Candidate>> = BTreeMap::new();
	for candidate in candidates {
		by_file.entry(candidate.key.file).or_default().push(candidate);
	}
	let files = by_file.iter().map(|(&file, own)| {
		let name = world.files.name(file);
		Ok((name, rewrite(name, own, world)?))
	});
	for (name, text) in files.collect::<Result<Vec<_>, String>>()? {
		std::fs::write(name, text).map_err(|error| format!("{name}: {error}"))?;
	}
	Ok(())
}
