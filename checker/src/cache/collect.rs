use rustc_hash::FxHashMap;

use super::snapshot::{File, Folder, Snapshot, stamp_of};
use crate::disk::{Answer, Kind, Read, earlier, look_at, seen};
use crate::facts::Set;
use crate::threads::{parallel, threads};
use crate::workspace::{base_name, folder_of};

#[derive(Default)]
struct Collected {
	folders: FxHashMap<&'static str, Folder>,
	linked: Vec<(&'static str, Kind)>,
}

fn file_of(name: &'static str, read: Read, is_loaded: bool) -> File {
	let stamp = read.stamp.filter(|stamp| stamp.is_older_than(seen().start));
	File { name, stamp, print: read.print, is_loaded }
}

impl Collected {
	fn folder(&mut self, path: &'static str) -> &mut Folder {
		self.folders.entry(path).or_insert_with(|| Folder { path, ..Folder::default() })
	}

	fn answer(&mut self, path: &'static str, answer: Answer) {
		if answer.is_link {
			self.linked.push((path, answer.kind));
		} else {
			self.folder(folder_of(path)).kinds.push((base_name(path), answer.kind));
		}
	}

	fn seen(loaded: &Set<&'static str>) -> Collected {
		let mut collected = Collected::default();
		let reads = seen().reads.to_map();
		for (path, answer) in seen().answers.to_map() {
			if !reads.contains_key(&path) {
				collected.answer(path.leak(), answer);
			}
		}
		for (path, read) in reads {
			let path: &'static str = path.leak();
			let file = file_of(base_name(path), read, loaded.contains(path));
			collected.folder(folder_of(path)).files.push(file);
		}
		for (path, listed) in seen().listed.to_map() {
			let folder = collected.folder(path.leak());
			folder.entries = Some(listed.print);
			folder.has_links = listed.has_links;
		}
		for path in seen().walked.keys() {
			collected.folder(path.leak()).is_walked = true;
		}
		collected
	}

	fn stamp(&mut self) -> Vec<Folder> {
		let found: Vec<Folder> = std::mem::take(&mut self.folders).into_values().collect();
		let chunks: Vec<&[Folder]> = found.chunks(256).collect();
		let stamps = parallel(&chunks, threads(), |folders| {
			folders.iter().map(|folder| stamp_of(folder.path)).collect::<Vec<_>>()
		});
		let mut present = Vec::new();
		for (mut folder, stamp) in found.into_iter().zip(stamps.into_iter().flatten()) {
			let is_empty = folder.files.is_empty() && folder.entries.is_none() && !folder.is_walked;
			let has_no_stamp = earlier().is_some_and(|earlier| earlier.has_other_entries(folder.path));
			if stamp.is_some() || has_no_stamp || !is_empty || folder.path.is_empty() {
				folder.stamp = stamp.filter(|stamp| stamp.is_older_than(seen().start));
				present.push(folder);
			} else if folder.kinds.iter().all(|(_, kind)| *kind == Kind::Missing) {
				self.answer(folder.path, look_at(folder.path));
			} else {
				seen().give_up();
			}
		}
		present
	}
}

fn joined(folders: Vec<Folder>) -> Vec<Folder> {
	let mut joined: Vec<Folder> = Vec::new();
	for folder in folders {
		match joined.last_mut().filter(|last| last.path == folder.path) {
			Some(last) => last.kinds.extend(folder.kinds),
			None => joined.push(folder),
		}
	}
	joined
}

pub struct Notes {
	listing: u128,
	loaded: Set<&'static str>,
	size: usize,
	snapshot: Snapshot,
}

impl Notes {
	pub fn take(listing: u128, loaded: Set<&'static str>) -> Notes {
		let size = seen().size();
		Notes { snapshot: collect(listing, &loaded), listing, loaded, size }
	}

	pub fn latest(self) -> Snapshot {
		if seen().size() == self.size { self.snapshot } else { collect(self.listing, &self.loaded) }
	}
}

fn collect(listing: u128, loaded: &Set<&'static str>) -> Snapshot {
	let mut collected = Collected::seen(loaded);
	let mut folders = Vec::new();
	while !collected.folders.is_empty() {
		folders.extend(collected.stamp());
	}
	folders.sort_by_key(|folder: &Folder| (folder.path.contains("/node_modules"), folder.path));
	Snapshot {
		folders: joined(folders),
		linked: collected.linked,
		links: seen().links.to_map().into_iter().map(|(path, real)| (&*path.leak(), &*real.leak())).collect(),
		rules: seen().rules.to_map().into_iter().map(|(path, rule)| file_of(path.leak(), rule, false)).collect(),
		listing,
	}
}
