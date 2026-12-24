use std::sync::{Arc, OnceLock};

use rustc_hash::FxHashMap;

use super::names::{EVERYTHING, Name, WHOLE_FILE};
use super::outline::FileOutline;
use super::survey::Survey;
use crate::facts::{FileId, Key, Set, UNKNOWN_FILE};
use crate::syntax::{N, offset};
use crate::workspace::{Files, is_java_script};

type Spot = (FileId, Name);

pub struct Reach {
	outlines: FxHashMap<FileId, FileOutline>,
	scripts: Vec<FileId>,
	importers: FxHashMap<FileId, FxHashMap<Name, Vec<Spot>>>,
	users: FxHashMap<&'static str, Vec<(FileId, bool)>>,
	by_anything: OnceLock<Arc<Found>>,
}

#[derive(Default)]
struct Found {
	names: FxHashMap<FileId, Set<Name>>,
	whole: Set<FileId>,
}

#[derive(Default)]
pub struct Reached {
	by_anything: Arc<Found>,
	by_these: Found,
}

pub enum Parts {
	Whole,
	Statements(Vec<usize>),
}

impl Reached {
	fn both(&self) -> [&Found; 2] {
		[&self.by_anything, &self.by_these]
	}

	fn has_whole(&self, file: FileId) -> bool {
		self.both().iter().any(|found| found.whole.contains(&file))
	}

	pub fn has(&self, file: FileId) -> bool {
		self.has_whole(file) || self.both().iter().any(|found| found.names.contains_key(&file))
	}

	pub fn parts_of(&self, survey: &Survey) -> Parts {
		if self.has_whole(survey.id) {
			return Parts::Whole;
		}
		let mut statements = Vec::new();
		for name in self.both().iter().filter_map(|found| found.names.get(&survey.id)).flatten() {
			match name {
				&WHOLE_FILE => return Parts::Whole,
				Name::Text(text) => {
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

impl<'a> Walk<'a> {
	fn new(graph: &'a Reach, by_anything: Arc<Found>) -> Walk<'a> {
		Walk { graph, found: Reached { by_anything, by_these: Found::default() }, queue: Vec::new() }
	}

	fn reach(&mut self, file: FileId, name: Name) {
		let Reached { by_anything, by_these } = &mut self.found;
		let is_known = by_anything.names.get(&file).is_some_and(|names| names.contains(&name));
		if !is_known && by_these.names.entry(file).or_default().insert(name) {
			self.queue.push((file, name));
		}
	}

	fn reach_importers(&mut self, target: FileId, name: Name) {
		let graph = self.graph;
		let Some(importers) = graph.importers.get(&target) else { return };
		let mut follow = |spots: &Vec<Spot>| {
			for &(file, local) in spots {
				let is_export_of_all = matches!(local, Name::Export("*", _));
				self.reach(file, if is_export_of_all { name } else { local });
			}
		};
		if name == EVERYTHING {
			importers.values().for_each(follow);
		} else {
			importers.get(&name).into_iter().chain(importers.get(&EVERYTHING)).for_each(&mut follow);
		}
	}

	fn reach_users(&mut self, global: &'static str) {
		let graph = self.graph;
		for &(file, is_member) in graph.users.get(global).into_iter().flatten() {
			self.reach(file, Name::Text(global));
			if is_member && !self.found.has_whole(file) {
				self.found.by_these.whole.insert(file);
				for &name in graph.outlines.get(&file).into_iter().flat_map(|outline| &outline.names) {
					self.reach(file, name);
				}
			}
		}
	}

	fn visit(&mut self, (file, name): Spot) {
		let graph = self.graph;
		if let Some(outline) = graph.outlines.get(&file) {
			for &dependent in outline.dependents.get(&name).into_iter().flatten() {
				self.reach(file, dependent);
			}
			if let Name::Text(text) = name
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
		Reach { outlines, scripts, importers, users, by_anything: OnceLock::new() }
	}

	fn reached_by_anything(&self) -> Arc<Found> {
		let walk = || {
			let mut walk = Walk::new(self, Arc::default());
			walk.reach_importers(UNKNOWN_FILE, EVERYTHING);
			Arc::new(walk.follow().by_these)
		};
		Arc::clone(self.by_anything.get_or_init(walk))
	}

	pub fn files_affected_by(&self, keys: impl Iterator<Item = Key>) -> Reached {
		self.files_naming(keys.map(|key| (key.file, Name::Candidate(key))))
	}

	pub fn files_naming(&self, spots: impl Iterator<Item = Spot>) -> Reached {
		let mut walk = Walk::new(self, self.reached_by_anything());
		spots.for_each(|(file, name)| walk.reach(file, name));
		let mut reached = walk.follow();
		reached.by_these.whole.extend(&self.scripts);
		reached
	}
}
