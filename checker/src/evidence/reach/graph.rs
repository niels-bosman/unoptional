use rustc_hash::FxHashMap;

use super::names::{IMPORTERS_OF_ALL, Importer, Names, WHOLE, declared, names_by_file, shows, signature_of};
use crate::evidence::names::{EVERYTHING, Name};
use crate::evidence::outline::FileOutline;
use crate::facts::FileId;
use crate::threads::{parallel, threads};

type Users = FxHashMap<&'static str, (u32, Vec<(FileId, bool)>)>;

#[derive(Default)]
struct Edges {
	ends: Vec<u32>,
	targets: Vec<u32>,
}

pub struct Graph {
	pub names: Vec<Names>,
	pub first: Vec<u32>,
	pub owners: Vec<u32>,
	importers: Vec<Vec<Importer>>,
	edges: Vec<Edges>,
	shows_all: Vec<bool>,
}

struct Plan<'a> {
	outlines: &'a [Option<FileOutline>],
	importers: &'a [Vec<Importer>],
	names: &'a [Names],
	first: &'a [u32],
	users: &'a Users,
}

impl Edges {
	fn close(&mut self) {
		self.ends.push(self.targets.len() as u32);
	}

	fn of(&self, node: u32) -> &[u32] {
		let at = node as usize;
		let start = at.checked_sub(1).map_or(0, |before| self.ends[before]);
		&self.targets[start as usize..self.ends[at] as usize]
	}
}

impl Plan<'_> {
	fn node(&self, file: FileId, name: Name) -> Option<u32> {
		Some(self.first[file.index()] + self.names[file.index()].id_of(name)?)
	}

	fn importers_of(&self, file: usize, name: Name, by_name: &FxHashMap<Name, Vec<&Importer>>, edges: &mut Edges) {
		let handed_on = |importer: &&Importer| importer.hands_on();
		let all = &self.importers[file];
		if name == EVERYTHING {
			let local = |importer: &Importer| if importer.hands_on() { name } else { importer.local };
			edges.targets.extend(all.iter().filter_map(|importer| self.node(importer.file, local(importer))));
			return;
		}
		if !all.is_empty() && shows(self.outlines[file].as_ref(), name) {
			edges.targets.push(self.first[file] + IMPORTERS_OF_ALL);
			edges.targets.extend(all.iter().filter(handed_on).filter_map(|importer| self.node(importer.file, name)));
		}
		for importer in by_name.get(&declared(name)).into_iter().flatten() {
			let is_signature = declared(name) != name;
			let local = if is_signature { signature_of(importer.local) } else { importer.local };
			edges.targets.extend(self.node(importer.file, local));
		}
	}

	fn edges_of(&self, file: usize) -> Edges {
		let mut edges = Edges::default();
		let id = FileId(file as u32);
		let mut by_name: FxHashMap<Name, Vec<&Importer>> = FxHashMap::default();
		for importer in &self.importers[file] {
			by_name.entry(importer.imported).or_default().push(importer);
		}
		let outline = self.outlines[file].as_ref();
		let own = outline.into_iter().flat_map(|outline| &outline.names);
		edges.targets.extend(own.filter_map(|&name| self.node(id, name)));
		edges.close();
		let of_all = by_name.get(&EVERYTHING).into_iter().flatten().filter(|importer| !importer.hands_on());
		edges.targets.extend(of_all.filter_map(|importer| self.node(importer.file, importer.local)));
		edges.close();
		for &name in &self.names[file].listed {
			if let Some(outline) = outline {
				let signature = match name {
					Name::Text(text) => outline.dependents.get(&Name::Signature(text)),
					_ => None,
				};
				let dependents = outline.dependents.get(&name).into_iter().chain(signature).flatten();
				edges.targets.extend(dependents.filter_map(|&dependent| self.node(id, dependent)));
				let global = name.text().filter(|text| outline.globals.contains(text));
				edges.targets.extend(global.and_then(|text| self.users.get(text)).map(|(node, _)| *node));
			}
			self.importers_of(file, name, &by_name, &mut edges);
			edges.close();
		}
		edges
	}

	fn edges_of_globals(&self) -> Edges {
		let mut users: Vec<_> = self.users.iter().collect();
		users.sort_unstable_by_key(|(_, (node, _))| *node);
		let mut edges = Edges::default();
		for (&global, (_, files)) in users {
			for &(file, is_member) in files {
				edges.targets.extend(self.node(file, Name::Text(global)));
				edges.targets.extend(is_member.then(|| self.first[file.index()] + WHOLE));
			}
			edges.close();
		}
		edges
	}
}

fn importers_by_file(outlines: &[Option<FileOutline>]) -> Vec<Vec<Importer>> {
	let mut importers: Vec<Vec<Importer>> = outlines.iter().map(|_| Vec::new()).collect();
	for (file, outline) in outlines.iter().enumerate() {
		for (local, imported, targets) in outline.iter().flat_map(|outline| &outline.imports) {
			for target in targets {
				let importer = Importer { imported: *imported, file: FileId(file as u32), local: *local };
				importers[target.index()].push(importer);
			}
		}
	}
	importers
}

fn users_of_globals(outlines: &[Option<FileOutline>]) -> Users {
	let mut users = Users::default();
	for (file, outline) in outlines.iter().enumerate() {
		for &(global, is_member) in outline.iter().flat_map(|outline| &outline.used_globals) {
			users.entry(global).or_default().1.push((FileId(file as u32), is_member));
		}
	}
	users
}

impl Graph {
	pub fn new(outlines: &[Option<FileOutline>]) -> Graph {
		let importers = importers_by_file(outlines);
		let names = names_by_file(outlines, &importers);
		let mut users = users_of_globals(outlines);
		let (mut first, mut next) = (Vec::with_capacity(names.len() + 1), 0);
		for own in &names {
			first.push(next);
			next += own.nodes();
		}
		first.push(next);
		for (node, _) in users.values_mut() {
			*node = next;
			next += 1;
		}
		let plan = Plan { outlines, importers: &importers, names: &names, first: &first, users: &users };
		let files: Vec<usize> = (0..names.len()).collect();
		let chunks: Vec<&[usize]> = files.chunks(64).collect();
		let found =
			parallel(&chunks, threads(), |chunk| chunk.iter().map(|&file| plan.edges_of(file)).collect::<Vec<_>>());
		let mut edges: Vec<Edges> = found.into_iter().flatten().collect();
		edges.push(plan.edges_of_globals());
		let owners = names.iter().enumerate().flat_map(|(file, own)| (0..own.nodes()).map(move |_| file as u32));
		let owners = owners.chain((first[names.len()]..next).map(|_| names.len() as u32)).collect();
		let shows_all =
			outlines.iter().map(|outline| outline.as_ref().is_none_or(|outline| outline.exported.is_none())).collect();
		Graph { names, first, owners, importers, edges, shows_all }
	}

	pub fn node(&self, file: FileId, name: Name) -> Option<u32> {
		Some(self.first[file.index()] + self.names[file.index()].id_of(name)?)
	}

	pub fn after(&self, node: u32) -> &[u32] {
		let owner = self.owners[node as usize] as usize;
		self.edges[owner].of(node - self.first[owner])
	}

	pub fn importers_of_unlisted(&self, file: FileId) -> &[Importer] {
		if self.shows_all[file.index()] { &self.importers[file.index()] } else { &[] }
	}
}
