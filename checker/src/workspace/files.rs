use std::sync::OnceLock;

use rustc_hash::FxHashMap;
use tsrs_ast::{SourceFile, is_external_or_common_js_module};
use tsrs_core::P;

use super::Workspace;
use crate::disk::read;
use crate::facts::FileId;

pub struct Files {
	names: Vec<&'static str>,
	tests: Vec<bool>,
	sources: Vec<bool>,
	ids: FxHashMap<&'static str, FileId>,
	loaded: FxHashMap<P<SourceFile>, FileId>,
	source_of: FxHashMap<FileId, P<SourceFile>>,
	texts: Vec<OnceLock<&'static str>>,
}

impl Files {
	pub(super) fn new(workspace: &Workspace, loaded: impl Iterator<Item = P<SourceFile>>) -> Files {
		let mut files = Files {
			names: vec!["unknown"],
			tests: vec![false],
			sources: vec![false],
			ids: FxHashMap::default(),
			loaded: FxHashMap::default(),
			source_of: FxHashMap::default(),
			texts: Vec::new(),
		};
		for &file in &workspace.sources {
			let id = files.add(file, workspace);
			files.sources[id.index()] = true;
		}
		for file in loaded {
			if !files.loaded.contains_key(&file) {
				let id = files.add(file.get().file_name(), workspace);
				files.loaded.insert(file, id);
				files.source_of.entry(id).or_insert(file);
			}
		}
		files.texts = files.names.iter().map(|_| OnceLock::new()).collect();
		files
	}

	fn add(&mut self, name: &'static str, workspace: &Workspace) -> FileId {
		if let Some(&id) = self.ids.get(name) {
			return id;
		}
		let id = FileId(u32::try_from(self.names.len()).unwrap_or(0));
		self.names.push(name);
		self.tests.push(workspace.is_test(name));
		self.sources.push(false);
		self.ids.insert(name, id);
		id
	}

	pub fn ids(&self) -> impl Iterator<Item = FileId> {
		(0..self.names.len()).map(|at| FileId(at as u32))
	}
	pub fn loaded_ids(&self) -> impl Iterator<Item = FileId> {
		self.source_of.keys().copied()
	}
	pub fn loaded(&self) -> impl Iterator<Item = P<SourceFile>> {
		self.loaded.keys().copied()
	}
	pub fn is_test(&self, id: FileId) -> bool {
		self.tests[id.index()]
	}
	pub fn is_module(&self, id: FileId) -> bool {
		self.source_of.get(&id).is_none_or(|file| is_external_or_common_js_module(*file))
	}
	pub fn is_source(&self, id: FileId) -> bool {
		self.sources[id.index()]
	}
	pub fn id(&self, file: P<SourceFile>) -> FileId {
		self.loaded[&file]
	}
	pub fn named(&self, name: &str) -> Option<FileId> {
		self.ids.get(name).copied()
	}
	pub fn name(&self, id: FileId) -> &'static str {
		self.names[id.index()]
	}
	pub fn text(&self, id: FileId) -> &'static str {
		self.texts[id.index()].get_or_init(|| match self.source_of.get(&id) {
			Some(file) => file.get().original_text(),
			None => read(self.name(id)).unwrap_or_default().leak(),
		})
	}
}
