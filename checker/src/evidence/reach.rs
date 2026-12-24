use rustc_hash::FxHashMap;

use super::names::{EVERYTHING, Name, WHOLE_FILE};
use super::outline::FileOutline;
use super::survey::Survey;
use crate::facts::{FileId, Key, Set};
use crate::syntax::{N, offset};
use crate::workspace::{Files, is_java_script};

type Spot = (FileId, Name);

pub struct Reach {
	outlines: FxHashMap<FileId, FileOutline>,
	scripts: Set<FileId>,
	importers: FxHashMap<FileId, FxHashMap<Name, Vec<Spot>>>,
	users: FxHashMap<&'static str, Vec<(FileId, bool)>>,
}

#[derive(Default)]
pub struct Reached {
	names: FxHashMap<FileId, Set<Name>>,
	whole: Set<FileId>,
}

pub enum Parts {
	Whole,
	Statements(Vec<usize>),
}

impl Reached {
	pub fn has(&self, file: FileId) -> bool {
		self.whole.contains(&file) || self.names.contains_key(&file)
	}

	pub fn files(&self) -> Set<FileId> {
		self.whole.iter().chain(self.names.keys()).copied().collect()
	}

	pub fn parts_of(&self, survey: &Survey) -> Parts {
		if self.whole.contains(&survey.id) {
			return Parts::Whole;
		}
		let mut statements = Vec::new();
		for name in self.names.get(&survey.id).into_iter().flatten() {
			match name {
				&WHOLE_FILE => return Parts::Whole,
				Name::Text(text) | Name::Signature(text) => {
					let uses = survey.names.get(text).into_iter().flatten();
					statements.extend(uses.map(|&node| survey.statement_at(offset(node.pos()))));
				}
				Name::Import(text) => {
					let loads = survey.loads.iter().filter(|load| load.text() == *text);
					statements.extend(loads.map(|&node| survey.statement_at(offset(node.pos()))));
				}
				Name::Candidate(key) if key.file == survey.id => statements.push(survey.statement_at(key.pos)),
				Name::Statement(start) => statements.push(survey.statement_at(*start)),
				Name::Candidate(_) | Name::Export(..) => {}
			}
		}
		let count = survey.file.get().statements().nodes().len();
		statements.retain(|&at| at < count);
		statements.sort_unstable();
		statements.dedup();
		Parts::Statements(statements)
	}
}

impl Parts {
	pub fn shared_with(self, other: Parts) -> Parts {
		match (self, other) {
			(Parts::Whole, parts) | (parts, Parts::Whole) => parts,
			(Parts::Statements(own), Parts::Statements(others)) => {
				Parts::Statements(own.into_iter().filter(|at| others.binary_search(at).is_ok()).collect())
			}
		}
	}

	pub fn has(&self, node: N, survey: &Survey) -> bool {
		match self {
			Parts::Whole => true,
			Parts::Statements(statements) => statements.binary_search(&survey.statement_at(offset(node.pos()))).is_ok(),
		}
	}
}

struct Walk<'a> {
	graph: &'a Reach,
	found: Reached,
	queue: Vec<Spot>,
}

impl Walk<'_> {
	fn reach(&mut self, file: FileId, name: Name) {
		let names = self.found.names.entry(file).or_default();
		let is_included = matches!(name, Name::Signature(text) if names.contains(&Name::Text(text)));
		if !is_included && names.insert(name) {
			self.queue.push((file, name));
		}
	}

	fn reach_importers(&mut self, target: FileId, name: Name) {
		let graph = self.graph;
		let Some(importers) = graph.importers.get(&target) else { return };
		if name == EVERYTHING {
			for &(file, local) in importers.values().flatten() {
				self.reach(file, if matches!(local, Name::Export("*", _)) { name } else { local });
			}
			return;
		}
		let imported = name.text().map_or(name, Name::Text);
		let exported = graph.outlines.get(&target).and_then(|outline| outline.exported.as_ref());
		if exported.is_none_or(|exported| exported.contains(&imported)) {
			for &(file, local) in importers.get(&EVERYTHING).into_iter().flatten() {
				self.reach(file, if matches!(local, Name::Export("*", _)) { name } else { local });
			}
		}
		for &(file, local) in importers.get(&imported).into_iter().flatten() {
			let signature = match local {
				Name::Text(text) | Name::Export(text, _) if imported != name => Name::Signature(text),
				_ => local,
			};
			self.reach(file, signature);
		}
	}

	fn reach_users(&mut self, global: &'static str) {
		let graph = self.graph;
		for &(file, is_member) in graph.users.get(global).into_iter().flatten() {
			self.reach(file, Name::Text(global));
			if is_member && (self.found.whole.insert(file) || graph.scripts.contains(&file)) {
				for &name in graph.outlines.get(&file).into_iter().flat_map(|outline| &outline.names) {
					self.reach(file, name);
				}
			}
		}
	}

	fn visit(&mut self, (file, name): Spot) {
		let graph = self.graph;
		if let Some(outline) = graph.outlines.get(&file) {
			let signature = match name {
				Name::Text(text) => outline.dependents.get(&Name::Signature(text)),
				_ => None,
			};
			for &dependent in outline.dependents.get(&name).into_iter().chain(signature).flatten() {
				self.reach(file, dependent);
			}
			if let Some(text) = name.text()
				&& outline.globals.contains(text)
			{
				self.reach_users(text);
			}
		}
		self.reach_importers(file, name);
	}

	fn follow(mut self) -> Reached {
		while let Some(spot) = self.queue.pop() {
			self.visit(spot);
		}
		self.found
	}
}

impl Reach {
	pub fn new(outlines: FxHashMap<FileId, FileOutline>, files: &Files) -> Reach {
		let mut importers: FxHashMap<FileId, FxHashMap<Name, Vec<Spot>>> = FxHashMap::default();
		let mut users: FxHashMap<&'static str, Vec<(FileId, bool)>> = FxHashMap::default();
		for (&file, outline) in &outlines {
			for (local, imported, targets) in &outline.imports {
				for &target in targets {
					importers.entry(target).or_default().entry(*imported).or_default().push((file, *local));
				}
			}
			for &(global, is_member) in &outline.used_globals {
				users.entry(global).or_default().push((file, is_member));
			}
		}
		let scripts = outlines.keys().copied().filter(|&file| is_java_script(files.name(file))).collect();
		Reach { outlines, scripts, importers, users }
	}

	pub fn files_affected_by(&self, keys: impl Iterator<Item = Key>) -> Reached {
		self.files_naming(keys.map(|key| (key.file, Name::Candidate(key))), Reached::default())
	}

	pub fn files_naming(&self, spots: impl Iterator<Item = Spot>, found: Reached) -> Reached {
		let mut walk = Walk { graph: self, found, queue: Vec::new() };
		spots.for_each(|(file, name)| walk.reach(file, name));
		let mut reached = walk.follow();
		reached.whole.extend(&self.scripts);
		reached
	}
}
