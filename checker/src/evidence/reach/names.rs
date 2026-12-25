use rustc_hash::FxHashMap;

use crate::evidence::names::{EVERYTHING, Name};
use crate::evidence::outline::FileOutline;
use crate::facts::FileId;
use crate::threads::{parallel, threads};

pub const WHOLE: u32 = 0;
pub const IMPORTERS_OF_ALL: u32 = 1;
const RESERVED: u32 = 2;

pub struct Importer {
	pub imported: Name,
	pub file: FileId,
	pub local: Name,
}

impl Importer {
	pub fn hands_on(&self) -> bool {
		matches!(self.local, Name::Export("*", _))
	}
}

#[derive(Default)]
pub struct Names {
	pub listed: Vec<Name>,
	ids: FxHashMap<Name, u32>,
}

pub fn declared(name: Name) -> Name {
	name.text().map_or(name, Name::Text)
}

pub fn signature_of(local: Name) -> Name {
	match local {
		Name::Text(text) | Name::Export(text, _) => Name::Signature(text),
		_ => local,
	}
}

pub fn shows(outline: Option<&FileOutline>, name: Name) -> bool {
	let exported = outline.and_then(|outline| outline.exported.as_ref());
	exported.is_none_or(|exported| exported.contains(&declared(name)))
}

impl Names {
	fn add(&mut self, name: Name) {
		let next = self.listed.len() as u32 + RESERVED;
		if *self.ids.entry(name).or_insert(next) == next {
			self.listed.push(name);
		}
	}

	pub fn id_of(&self, name: Name) -> Option<u32> {
		self.ids.get(&name).copied()
	}

	pub fn at(&self, id: u32) -> Option<Name> {
		self.listed.get(id.checked_sub(RESERVED)? as usize).copied()
	}

	pub fn nodes(&self) -> u32 {
		self.listed.len() as u32 + RESERVED
	}

	fn of(outline: Option<&FileOutline>, importers: &[Importer]) -> Names {
		let mut names = Names::default();
		importers.iter().for_each(|importer| names.add(importer.imported));
		let Some(outline) = outline else { return names };
		for (&name, dependents) in &outline.dependents {
			names.add(name);
			dependents.iter().for_each(|&dependent| names.add(dependent));
		}
		outline.names.iter().for_each(|&name| names.add(name));
		outline.used_globals.iter().for_each(|&(global, _)| names.add(Name::Text(global)));
		for &(local, ..) in &outline.imports {
			names.add(if matches!(local, Name::Export("*", _)) { EVERYTHING } else { local });
			names.add(signature_of(local));
		}
		names
	}
}

fn hand_on(names: &mut [Names], outlines: &[Option<FileOutline>], importers: &[Vec<Importer>]) {
	let mut queue: Vec<usize> =
		(0..names.len()).filter(|&file| importers[file].iter().any(Importer::hands_on)).collect();
	let mut done = vec![0; names.len()];
	while let Some(file) = queue.pop() {
		let known = std::mem::replace(&mut done[file], names[file].listed.len());
		let fresh = names[file].listed[known..].iter().copied();
		let shown: Vec<Name> = fresh.filter(|&name| shows(outlines[file].as_ref(), name)).collect();
		for importer in importers[file].iter().filter(|importer| importer.hands_on()) {
			let target = importer.file.index();
			let before = names[target].listed.len();
			shown.iter().for_each(|&name| names[target].add(name));
			if names[target].listed.len() > before && !importers[target].is_empty() {
				queue.push(target);
			}
		}
	}
}

pub fn names_by_file(outlines: &[Option<FileOutline>], importers: &[Vec<Importer>]) -> Vec<Names> {
	let files: Vec<usize> = (0..outlines.len()).collect();
	let chunks: Vec<&[usize]> = files.chunks(256).collect();
	let named = |file: &usize| Names::of(outlines[*file].as_ref(), &importers[*file]);
	let found = parallel(&chunks, threads(), |chunk| chunk.iter().map(named).collect::<Vec<_>>());
	let mut names: Vec<Names> = found.into_iter().flatten().collect();
	hand_on(&mut names, outlines, importers);
	names
}
