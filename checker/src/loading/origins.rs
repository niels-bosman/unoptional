use crate::disk::{exists, read_early, real_path};
use crate::workspace::folder_of;

fn package_folder(folder: &str, name: &str) -> Option<String> {
	let types_name = match name.strip_prefix('@').and_then(|scoped| scoped.split_once('/')) {
		Some((scope, rest)) => format!("{scope}__{rest}"),
		None => name.to_owned(),
	};
	let mut folder = folder;
	loop {
		let places = [format!("{folder}/node_modules/@types/{types_name}"), format!("{folder}/node_modules/{name}")];
		if let Some(found) = places.iter().find(|place| exists(place)) {
			return Some(real_path(found));
		}
		if folder.is_empty() {
			return None;
		}
		folder = folder_of(folder);
	}
}

fn package_name(types: &str) -> &str {
	let parts = if types.starts_with('@') { 2 } else { 1 };
	match types.match_indices('/').nth(parts - 1) {
		Some((end, _)) if !types.starts_with('.') => &types[..end],
		_ => types,
	}
}

pub(super) fn origin_of_types(folder: &str, types: &str) -> String {
	let origin = package_folder(folder, package_name(types)).unwrap_or_else(|| folder.to_owned());
	format!("{types} from {origin}")
}

fn type_reference(line: &str) -> Option<&str> {
	let rest = line.strip_prefix("///")?.trim_start().strip_prefix("<reference")?;
	let rest = rest.trim_start().strip_prefix("types=")?.strip_prefix(['"', '\''])?;
	let (types, end) = rest.split_once(['"', '\''])?;
	(end.trim_start() == "/>").then_some(types)
}

pub(super) fn origins_of_globals(file: &str) -> Vec<String> {
	let text = read_early(file).unwrap_or_default();
	let is_comment = |line: &str| {
		line.starts_with("//") && !line[2..].strip_prefix('/').is_some_and(|rest| rest.trim_start().starts_with('<'))
	};
	let lines: Vec<&str> = text.lines().map(str::trim).filter(|line| !line.is_empty() && !is_comment(line)).collect();
	let references: Vec<&str> = lines.iter().filter_map(|line| type_reference(line)).collect();
	if references.is_empty() || references.len() < lines.len() {
		return vec![file.to_owned()];
	}
	references.into_iter().map(|types| origin_of_types(folder_of(file), types)).collect()
}
