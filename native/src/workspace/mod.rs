mod files;
mod listing;
mod paths;

use rustc_hash::FxHashMap;
use tsrs_ast::SourceFile;
use tsrs_core::P;

use crate::facts::Set;
use crate::threads::parallel;

pub use files::Files;
use listing::{list_files, read_manifest};
pub use paths::*;

pub struct World {
	pub workspace: Workspace,
	pub files: &'static Files,
	ambient_modules: Set<&'static str>,
}

impl World {
	pub fn new(workspace: Workspace, loaded: impl Iterator<Item = P<SourceFile>> + Clone) -> World {
		let ambient_modules = loaded.clone().flat_map(|file| file.get().ambient_module_names()).copied().collect();
		let files = Box::leak(Box::new(Files::new(&workspace, loaded)));
		World { workspace, files, ambient_modules }
	}

	pub fn is_ambient_module(&self, specifier: &str) -> bool {
		self.ambient_modules.iter().any(|name| match name.split_once('*') {
			Some((start, end)) => specifier.strip_prefix(start).is_some_and(|rest| rest.ends_with(end)),
			None => *name == specifier,
		})
	}
}

pub struct Workspace {
	pub root: String,
	pub configs: Vec<String>,
	pub sources: Vec<&'static str>,
	pub listed: Set<&'static str>,
	package_names: Vec<String>,
	manifests: FxHashMap<String, bool>,
	modules: FxHashMap<&'static str, Vec<&'static str>>,
}

impl Workspace {
	pub fn open(folder: &str) -> Workspace {
		let root = std::fs::canonicalize(folder)
			.map_or_else(|_| folder.to_owned(), |path| path.to_string_lossy().into_owned());
		let relative = list_files(&root);
		let chunks: Vec<&[String]> = relative.chunks(1024).collect();
		let files: Vec<&'static str> = parallel(&chunks, 8, |chunk| {
			let paths = chunk.iter().map(|file| format!("{root}/{file}"));
			paths
				.filter(|file| std::fs::metadata(file).is_ok_and(|found| found.is_file()))
				.map(|file| &*file.leak())
				.collect::<Vec<_>>()
		})
		.concat();
		let mut manifests = FxHashMap::default();
		let mut package_names = Vec::new();
		for file in files.iter().filter(|file| base_name(file) == "package.json") {
			let (name, is_private) = read_manifest(file);
			manifests.insert(folder_of(file).to_owned(), is_private);
			package_names.extend(name);
		}
		let mut configs: Vec<String> =
			files.iter().filter(|file| base_name(file) == "tsconfig.json").map(|&file| file.to_owned()).collect();
		configs.sort_by(|a, b| b.split('/').count().cmp(&a.split('/').count()).then_with(|| a.cmp(b)));
		let sources: Vec<&'static str> = files.iter().copied().filter(|file| is_source(file)).collect();
		let mut modules: FxHashMap<&'static str, Vec<&'static str>> = FxHashMap::default();
		for module in sources.iter().map(|file| module_of(file)) {
			modules.entry(base_name(module)).or_default().push(module);
		}
		Workspace { root, configs, sources, listed: files.into_iter().collect(), package_names, manifests, modules }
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
