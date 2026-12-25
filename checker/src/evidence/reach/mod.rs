mod graph;
mod names;

use std::sync::Arc;

use rustc_hash::FxHashMap;

use super::names::{EVERYTHING, Name, WHOLE_FILE};
use super::outline::FileOutline;
use super::survey::Survey;
use crate::facts::{FileId, Key, Set};
use crate::syntax::{N, offset};
use crate::workspace::{Files, is_java_script};
use graph::Graph;
use names::WHOLE;

type Spot = (FileId, Name);

pub struct Reach {
	graph: Arc<Graph>,
	scripts: Arc<Set<FileId>>,
}

pub struct Reached {
	graph: Arc<Graph>,
	scripts: Arc<Set<FileId>>,
	seen: Vec<u64>,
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

impl Reached {
	fn has_seen(&self, node: u32) -> bool {
		self.seen[node as usize / 64] & (1 << (node % 64)) != 0
	}

	pub fn has(&self, file: FileId) -> bool {
		self.files.contains(&file)
	}

	pub fn files(self) -> Set<FileId> {
		self.files
	}

	fn names_in(&self, file: FileId) -> impl Iterator<Item = Name> {
		let (own, first) = (&self.graph.names[file.index()], self.graph.first[file.index()]);
		let seen = (0..own.nodes()).filter(move |&at| self.has_seen(first + at)).filter_map(|at| own.at(at));
		seen.chain(self.unlisted.get(&file).into_iter().flatten().copied())
	}

	pub fn parts_of(&self, survey: &Survey) -> Parts {
		let file = survey.id;
		if self.scripts.contains(&file) || self.has_seen(self.graph.first[file.index()] + WHOLE) {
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
		if let Some(node) = self.graph.node(file, name) {
			queue.push(node);
		} else if self.unlisted.entry(file).or_default().insert(name) {
			self.files.insert(file);
			unlisted.push((file, name));
		}
	}

	fn follow(&mut self, spots: impl Iterator<Item = Spot>) {
		let graph = Arc::clone(&self.graph);
		let (mut queue, mut unlisted) = (Vec::new(), Vec::new());
		spots.for_each(|spot| self.reach(spot, &mut queue, &mut unlisted));
		while let Some((file, name)) = unlisted.pop() {
			for importer in graph.importers_of_unlisted(file).iter().filter(|importer| importer.imported == EVERYTHING)
			{
				let local = if importer.hands_on() { name } else { importer.local };
				self.reach((importer.file, local), &mut queue, &mut unlisted);
			}
		}
		let mut are_reached = vec![false; graph.names.len() + 1];
		while let Some(node) = queue.pop() {
			let (word, bit) = (node as usize / 64, 1 << (node % 64));
			if self.seen[word] & bit == 0 {
				self.seen[word] |= bit;
				are_reached[graph.owners[node as usize] as usize] = true;
				queue.extend(graph.after(node).iter().filter(|&&next| !self.has_seen(next)));
			}
		}
		let reached = are_reached.iter().take(graph.names.len()).enumerate().filter(|(_, is_reached)| **is_reached);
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
		Reach { graph: Arc::new(Graph::new(&by_file)), scripts: Arc::new(scripts) }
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
			graph: Arc::clone(&self.graph),
			scripts: Arc::default(),
			seen: vec![0; self.graph.owners.len() / 64 + 1],
			files: Set::default(),
			unlisted: FxHashMap::default(),
		}
	}
}
