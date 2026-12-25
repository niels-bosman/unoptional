mod files;
mod listing;
mod paths;
mod watched;

use rustc_hash::FxHashMap;
use tsrs_ast::SourceFile;
use tsrs_core::P;

use crate::disk::is_file;
use crate::facts::{FileId, Set};
use crate::threads::parallel;

pub use files::Files;
use listing::read_manifest;
pub use listing::{Listed, Listing, configs_among, tests_among};
pub use paths::*;
pub use watched::watch_git;

pub struct World {
	pub workspace: Workspace,
	pub files: &'static Files,
	declared_modules: Vec<(&'static str, FileId)>,
}

impl World {
	pub fn new(workspace: Workspace, loaded: impl Iterator<Item = P<SourceFile>> + Clone) -> World {
		let files: &'static Files = Box::leak(Box::new(Files::new(&workspace, loaded.clone())));
		let own: Set<P<SourceFile>> = loaded.filter(|file| !is_outside(file.get().file_name())).collect();
		let modules_in = |file: P<SourceFile>| file.get().ambient_module_names().iter().map(move |name| (*name, file));
		let declared_modules =
			own.into_iter().flat_map(modules_in).map(|(name, file)| (name, files.id(file))).collect();
		World { workspace, files, declared_modules }
	}

	pub fn files_declaring(&self, specifier: &str) -> Vec<FileId> {
		let is_named = |name: &str| match name.split_once('*') {
			Some((start, end)) => specifier.strip_prefix(start).is_some_and(|rest| rest.ends_with(end)),
			None => name == specifier,
		};
		self.declared_modules.iter().filter(|(name, _)| is_named(name)).map(|(_, file)| *file).collect()
	}
}

pub struct Workspace {
	pub root: String,
	pub sources: Vec<&'static str>,
	pub listed: Set<&'static str>,
	pub listing: u128,
	pub is_from_git: bool,
	package_names: Vec<String>,
	manifests: FxHashMap<String, bool>,
	modules: FxHashMap<&'static str, Vec<&'static str>>,
}

impl Workspace {
	pub fn new(root: String, listed: Listed) -> Workspace {
		let (listing, is_from_git) = (listed.print(), listed.is_from_git);
		let listed: &'static [String] = listed.files.leak();
		let chunks: Vec<&[String]> = listed.chunks(1024).collect();
		let files: Vec<&'static str> = parallel(&chunks, 8, |chunk| {
			chunk.iter().filter(|file| is_file(file)).map(String::as_str).collect::<Vec<_>>()
		})
		.concat();
		let mut manifests = FxHashMap::default();
		let mut package_names = Vec::new();
		for file in files.iter().filter(|file| base_name(file) == "package.json") {
			let (name, is_private) = read_manifest(file);
			manifests.insert(folder_of(file).to_owned(), is_private);
			package_names.extend(name);
		}
		let sources: Vec<&'static str> = files.iter().copied().filter(|file| is_source(file)).collect();
		let mut modules: FxHashMap<&'static str, Vec<&'static str>> = FxHashMap::default();
		for module in sources.iter().map(|file| module_of(file)) {
			modules.entry(base_name(module)).or_default().push(module);
		}
		Workspace {
			root,
			sources,
			listed: files.into_iter().collect(),
			listing,
			is_from_git,
			package_names,
			manifests,
			modules,
		}
	}

	pub fn relative<'a>(&self, file: &'a str) -> &'a str {
		file.strip_prefix(self.root.as_str()).and_then(|rest| rest.strip_prefix('/')).unwrap_or(file)
	}

	pub fn is_test(&self, file: &str) -> bool {
		is_test_path(self.relative(file))
	}

	pub fn is_published(&self, file: &str) -> bool {
		let mut folder = folder_of(file);
		loop {
			if let Some(is_private) = self.manifests.get(folder) {
				return !is_private;
			}
			if folder == self.root || folder.is_empty() {
				return false;
			}
			folder = folder_of(folder);
		}
	}

	pub fn has_module(&self, specifier: &str) -> bool {
		let wanted = module_of(specifier);
		let without_alias = wanted.split_once('/').map_or(wanted, |(_, rest)| rest);
		self.modules.get(base_name(wanted)).is_some_and(|modules| {
			modules.iter().any(|module| module.strip_suffix(without_alias).is_some_and(|folder| folder.ends_with('/')))
		})
	}

	pub fn has_package(&self, specifier: &str) -> bool {
		self.package_names.iter().any(|name| {
			specifier.strip_prefix(name.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
		})
	}
}
