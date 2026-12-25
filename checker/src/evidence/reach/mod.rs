mod graph;
mod hub;
mod marks;
mod names;

use std::sync::{Arc, LazyLock, OnceLock};

use rustc_hash::FxHashMap;

use super::names::{EVERYTHING, Name, WHOLE_FILE};
use super::outline::FileOutline;
use super::survey::Survey;
use crate::facts::{FileId, Key, Set};
use crate::syntax::{N, offset};
use crate::workspace::{Files, is_java_script};
use graph::Graph;
use hub::Hub;
use marks::Marks;
use names::WHOLE;

type Spot = (FileId, Name);

struct Map {
	graph: Graph,
	hub: OnceLock<Hub>,
}

type LateMap = LazyLock<Map, Box<dyn FnOnce() -> Map + Send>>;

pub struct Reach {
	map: Arc<LateMap>,
	scripts: Arc<Set<FileId>>,
}

pub struct Reached {
	map: Arc<LateMap>,
	scripts: Arc<Set<FileId>>,
	seen: Marks,
	files: Set<FileId>,
	unlisted: FxHashMap<FileId, Set<Name>>,
}

pub enum Parts {
	Whole,
	Statements(Vec<usize>),
}

impl Parts {
	pub fn is_empty(&self) -> bool {
		matches!(self, Parts::Statements(statements) if statements.is_empty())
	}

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

impl Map {
	fn hub(&self) -> &Hub {
		self.hub.get_or_init(|| Hub::of(&self.graph))
	}
}

impl Reached {
	pub fn has(&self, file: FileId) -> bool {
		self.files.contains(&file)
	}

	pub fn files(self) -> Set<FileId> {
		self.files
	}

	fn names_in(&self, file: FileId) -> impl Iterator<Item = Name> {
		let (own, first) = (&self.map.graph.names[file.index()], self.map.graph.first[file.index()]);
		let seen = (0..own.nodes()).filter(move |&at| self.seen.has(first + at)).filter_map(|at| own.at(at));
		seen.chain(self.unlisted.get(&file).into_iter().flatten().copied())
	}

	pub fn parts_of(&self, survey: &Survey) -> Parts {
		let file = survey.id;
		if self.scripts.contains(&file) || self.seen.has(self.map.graph.first[file.index()] + WHOLE) {
			return Parts::Whole;
		}
		let mut statements = Vec::new();
		for name in self.names_in(file) {
			match name {
				WHOLE_FILE => return Parts::Whole,
				Name::Text(text) | Name::Signature(text) => {
					let uses = survey.names.get(text).into_iter().flatten();
					statements.extend(uses.map(|&node| survey.statement_at(offset(node.pos()))));
				}
				Name::Import(text) => {
					let loads = survey.loads.iter().filter(|load| load.text() == text);
					statements.extend(loads.map(|&node| survey.statement_at(offset(node.pos()))));
				}
				Name::Candidate(key) if key.file == file => statements.push(survey.statement_at(key.pos)),
				Name::Statement(start) => statements.push(survey.statement_at(start)),
				Name::Candidate(_) | Name::Export(..) => {}
			}
		}
		let count = survey.file.get().statements().nodes().len();
		statements.retain(|&at| at < count);
		statements.sort_unstable();
		statements.dedup();
		Parts::Statements(statements)
	}

	fn reach(&mut self, (file, name): Spot, queue: &mut Vec<u32>, unlisted: &mut Vec<Spot>) {
		if let Some(node) = self.map.graph.node(file, name) {
			queue.push(node);
		} else if self.unlisted.entry(file).or_default().insert(name) {
			self.files.insert(file);
			unlisted.push((file, name));
		}
	}

	fn follow(&mut self, spots: impl Iterator<Item = Spot>) {
		let map = Arc::clone(&self.map);
		let (graph, hub) = (&map.graph, map.hub());
		let (mut queue, mut unlisted) = (Vec::new(), Vec::new());
		spots.for_each(|spot| self.reach(spot, &mut queue, &mut unlisted));
		while let Some((file, name)) = unlisted.pop() {
			for importer in graph.importers_of_unlisted(file).iter().filter(|importer| importer.imported == EVERYTHING)
			{
				let local = if importer.hands_on() { name } else { importer.local };
				self.reach((importer.file, local), &mut queue, &mut unlisted);
			}
		}
		while let Some(node) = queue.pop() {
			if self.seen.has(node) {
				continue;
			}
			if hub.members.has(node) {
				self.seen.add_all(&hub.reached);
			} else {
				self.seen.add(node);
				queue.extend(graph.after(node).iter().filter(|&&next| !self.seen.has(next)));
			}
		}
		let nodes = graph.first.windows(2).enumerate();
		let reached = nodes.filter(|(_, nodes)| self.seen.has_any(nodes[0]..nodes[1]));
		self.files.extend(reached.map(|(file, _)| FileId(file as u32)));
	}
}

impl Reach {
	pub fn new(outlines: Vec<(FileId, FileOutline)>, files: &Files) -> Reach {
		let scripts = outlines.iter().map(|(file, _)| *file).filter(|&file| is_java_script(files.name(file))).collect();
		let mut by_file: Vec<Option<FileOutline>> = files.ids().map(|_| None).collect();
		for (file, outline) in outlines {
			by_file[file.index()] = Some(outline);
		}
		let draw = move || Map { graph: Graph::new(&by_file), hub: OnceLock::new() };
		let map: Arc<LateMap> = Arc::new(LazyLock::new(Box::new(draw)));
		let ahead = Arc::clone(&map);
		std::thread::spawn(move || _ = ahead.hub());
		Reach { map, scripts: Arc::new(scripts) }
	}

	pub fn files_affected_by(&self, keys: impl Iterator<Item = Key>) -> Reached {
		self.files_naming(keys.map(|key| (key.file, Name::Candidate(key))))
	}

	pub fn files_naming(&self, spots: impl Iterator<Item = Spot>) -> Reached {
		let mut reached = Reached {
			scripts: Arc::clone(&self.scripts),
			files: self.scripts.iter().copied().collect(),
			..self.nothing()
		};
		reached.follow(spots);
		reached
	}

	pub fn nothing(&self) -> Reached {
		Reached {
			map: Arc::clone(&self.map),
			scripts: Arc::default(),
			seen: Marks::new(self.map.graph.owners.len()),
			files: Set::default(),
			unlisted: FxHashMap::default(),
		}
	}
}
