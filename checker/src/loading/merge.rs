use rustc_hash::FxHashMap;
use tsrs_core::Tristate;

use super::Planned;
use super::configs::Parsed;
use super::globals::is_global;
use super::origins::{origin_of_types, origins_of_globals};
use crate::facts::Set;
use crate::threads::{parallel, threads};
use crate::workspace::{folder_of, is_script};

fn settings_of(parsed: &Parsed) -> String {
	let folder = folder_of(&parsed.config);
	let mut options = parsed.options.get().clone();
	for option in [
		&mut options.composite,
		&mut options.declaration,
		&mut options.declaration_map,
		&mut options.emit_declaration_only,
		&mut options.incremental,
		&mut options.inline_source_map,
		&mut options.inline_sources,
		&mut options.no_emit,
		&mut options.remove_comments,
		&mut options.source_map,
	] {
		*option = Tristate::Unknown;
	}
	for option in [
		&mut options.config_file_path,
		&mut options.declaration_dir,
		&mut options.out_dir,
		&mut options.root_dir,
		&mut options.ts_build_info_file,
	] {
		option.clear();
	}
	let types = options.types.clone().unwrap_or_default();
	let stands_alone = types.iter().any(|name| name == "*") || !parsed.files.iter().all(|file| is_script(file));
	let origins: Vec<String> = types.iter().map(|name| origin_of_types(folder, name)).collect();
	format!("{options:?}{origins:?}{}", if stands_alone { &parsed.config } else { "" })
}

fn group_by<T: Sync>(items: Vec<T>, key_of: impl Fn(&T) -> String + Sync) -> Vec<Vec<T>> {
	let mut places: FxHashMap<String, usize> = FxHashMap::default();
	let mut groups: Vec<Vec<T>> = Vec::new();
	let keys = parallel(&items, threads(), key_of);
	for (item, key) in items.into_iter().zip(keys) {
		let place = *places.entry(key).or_insert(groups.len());
		if place == groups.len() {
			groups.push(Vec::new());
		}
		groups[place].push(item);
	}
	groups
}

pub(super) fn merge_programs(configs: Vec<Parsed>) -> Vec<Planned> {
	let mut taken = Set::default();
	let claimed: Vec<(Parsed, Vec<String>)> = configs
		.into_iter()
		.map(|parsed| {
			let own = parsed.files.iter().filter(|file| taken.insert((*file).clone())).cloned().collect();
			(parsed, own)
		})
		.collect();
	let by_settings = group_by(claimed, |(parsed, _)| settings_of(parsed));
	let mut files: Vec<&String> =
		by_settings.iter().filter(|alike| alike.len() > 1).flatten().flat_map(|(parsed, _)| &parsed.files).collect();
	files.sort_unstable();
	files.dedup();
	let chunks: Vec<&[&String]> = files.chunks(64).collect();
	let globals = parallel(&chunks, threads(), |files| {
		let globals = files.iter().filter(|file| is_global(file));
		globals.map(|file| ((*file).clone(), origins_of_globals(file))).collect::<Vec<_>>()
	});
	let globals: FxHashMap<String, Vec<String>> = globals.into_iter().flatten().collect();
	let globals_of = |parsed: &Parsed| {
		let mut found: Vec<String> = parsed.files.iter().filter(|file| globals.contains_key(*file)).cloned().collect();
		found.sort_unstable();
		found
	};
	let origins_of = |(parsed, _): &(Parsed, Vec<String>)| {
		let mut origins: Vec<&str> =
			parsed.files.iter().filter_map(|file| globals.get(file)).flatten().map(String::as_str).collect();
		origins.sort_unstable();
		origins.dedup();
		origins.join("\n")
	};
	let alike = by_settings
		.into_iter()
		.flat_map(|alike| if alike.len() > 1 { group_by(alike, origins_of) } else { vec![alike] });
	alike
		.map(|alike| {
			let (first, _) = &alike[0];
			let configs = alike.iter().map(|(parsed, _)| parsed.config.clone()).collect();
			let references: Set<String> =
				alike.iter().flat_map(|(parsed, _)| parsed.references.iter().cloned()).collect();
			let references = references.into_iter().collect();
			if alike.len() == 1 {
				return Planned { configs, references, files: first.files.clone(), is_gathered: first.has_strays };
			}
			let mut known = Set::default();
			let own = alike.iter().flat_map(|(_, own)| own.iter().cloned());
			let files = own.chain(globals_of(first)).filter(|file| known.insert(file.clone())).collect();
			Planned { configs, references, files, is_gathered: true }
		})
		.collect()
}
