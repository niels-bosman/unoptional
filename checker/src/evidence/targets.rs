use rustc_hash::FxHashMap;

use super::names::{EVERYTHING, Name};
use super::outline::Outline;
use super::survey::Survey;
use crate::crew::Crew;
use crate::facts::FileId;
use crate::lane::{Definition, Lane};
use crate::syntax::*;
use crate::workspace::{World, folder_of, is_declaration_file, is_script, resolve};

fn is_asset(specifier: &str) -> bool {
	let Some((_, ending)) = specifier.rsplit_once('.').filter(|_| !specifier.contains('?')) else {
		return specifier.contains('?');
	};
	let is_ending = !ending.is_empty() && ending.bytes().all(|byte| byte.is_ascii_alphanumeric());
	let is_code = is_script(&specifier.to_ascii_lowercase())
		|| ["vue", "svelte", "astro"].iter().any(|code| code.eq_ignore_ascii_case(ending));
	is_ending && !is_code
}

impl World {
	pub fn should_resolve(&self, specifier: &str) -> bool {
		let is_path = matches!(specifier.as_bytes(), [b'/' | b'.' | b'#', ..] | [b'@' | b'~' | b'$', b'/', ..]);
		(is_path || self.workspace.has_package(specifier)) && !is_asset(specifier)
	}

	pub(super) fn target_by_path(&self, from: FileId, specifier: &str) -> Option<FileId> {
		let path = resolve(folder_of(self.files.name(from)), specifier);
		let endings = [
			"",
			".ts",
			".tsx",
			".mts",
			".cts",
			".vue",
			".d.ts",
			"/index.ts",
			"/index.tsx",
			".js",
			".jsx",
			".mjs",
			".cjs",
			"/index.js",
		];
		let script = [("cjsx", "ctsx"), ("mjsx", "mtsx"), ("jsx", "tsx"), ("cjs", "cts"), ("mjs", "mts"), ("js", "ts")]
			.iter()
			.find_map(|(js, ts)| Some(format!("{}.{ts}", path.strip_suffix(js)?.strip_suffix('.')?)));
		endings
			.iter()
			.map(|ending| format!("{path}{ending}"))
			.chain(script)
			.filter_map(|file| self.files.named(&file))
			.find(|id| self.files.is_source(*id))
	}
}

impl Crew {
	fn targets_in_any_project(&self, from: FileId, specifier: &str) -> Vec<FileId> {
		let files = self.world.files;
		let targets = self.members.iter().flat_map(|member| member.project.targets_of(specifier, files.name(from)));
		targets.filter_map(|target| files.named(target)).collect()
	}

	fn targets_of(&self, lane: &mut Lane, from: FileId, specifier: N) -> (Vec<FileId>, Vec<FileId>) {
		let World { workspace, files, .. } = &self.world;
		let mut targets: Vec<FileId> = files_among(lane.definitions_at(specifier)).collect();
		let is_found = targets.iter().any(|&file| {
			let name = files.name(file);
			!is_declaration_file(name) || workspace.listed.contains(name)
		});
		let specifier = specifier.text();
		if is_found {
			return (targets, Vec::new());
		}
		let declaring = self.world.files_declaring(specifier);
		if !self.world.should_resolve(specifier) {
			return (targets, declaring);
		}
		let by_path = specifier.starts_with('.').then(|| self.world.target_by_path(from, specifier)).flatten();
		if let Some(target) = by_path {
			targets.push(target);
		} else {
			targets.extend(self.targets_in_any_project(from, specifier));
		}
		(targets, declaring)
	}

	pub fn imports_of(&self, lane: &mut Lane, survey: &Survey, outline: &Outline) -> Vec<(Name, Name, Vec<FileId>)> {
		let mut known: FxHashMap<N, (Vec<FileId>, Vec<FileId>)> = FxHashMap::default();
		let loads = survey.loads.iter().map(|&specifier| (Name::Import(specifier.text()), EVERYTHING, specifier));
		let imports = outline.imports.iter().map(|import| (import.local, import.imported, import.specifier));
		imports
			.chain(loads)
			.flat_map(|(local, imported, specifier)| {
				let (targets, declaring) =
					known.entry(specifier).or_insert_with(|| self.targets_of(lane, survey.id, specifier)).clone();
				[(local, imported, targets), (local, EVERYTHING, declaring)]
			})
			.filter(|(_, _, targets)| !targets.is_empty())
			.collect()
	}
}

pub fn files_among(definitions: &[Definition]) -> impl Iterator<Item = FileId> {
	definitions.iter().filter(|definition| definition.is_file()).map(|definition| definition.key.file)
}
