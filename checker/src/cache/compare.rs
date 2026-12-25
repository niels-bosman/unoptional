use std::sync::atomic::{AtomicBool, Ordering};

use super::snapshot::{File, Folder, Snapshot, on_disk};
use crate::disk::{Kind, Stamp, look_at, print_of, print_of_entries, print_of_rule, seen};
use crate::threads::{parallel, threads};
use crate::workspace::Listing;

struct Compared {
	folders: Vec<Folder>,
	is_restamped: bool,
	may_list_others: bool,
}

fn restamp(old: Option<Stamp>, new: Option<Stamp>) -> Option<Stamp> {
	new.filter(|stamp| old == new || stamp.is_older_than(seen().start))
}

impl File {
	fn restamped(&self, path: &str, print_of: impl Fn(&str) -> Option<u128>) -> Option<File> {
		let stamp = Stamp::of(path);
		let is_same = (stamp.is_some() && stamp == self.stamp) || print_of(path) == Some(self.print);
		is_same.then(|| File { stamp: restamp(self.stamp, stamp), ..self.clone() })
	}
}

fn is_kind(path: &str, kind: Kind) -> bool {
	look_at(path).kind == kind
}

fn print_of_text(path: &str) -> Option<u128> {
	tsrs_vfs::osvfs::fs().read_file(path).map(|text| print_of(&text))
}

impl Folder {
	fn restamped(&self) -> Option<Folder> {
		let path = self.path;
		let stamp = Stamp::of(&on_disk(path));
		let is_same = stamp.is_some() && stamp == self.stamp;
		if !is_same && !self.kinds.iter().all(|(name, kind)| is_kind(&format!("{path}/{name}"), *kind)) {
			return None;
		}
		if let Some(entries) = self.entries.filter(|_| !is_same || self.has_links) {
			let found = tsrs_vfs::osvfs::fs().get_accessible_entries(&on_disk(path));
			if print_of_entries(&found) != entries {
				return None;
			}
		}
		let files = self.files.iter().map(|file| file.restamped(&format!("{path}/{}", file.name), print_of_text));
		Some(Folder { stamp: restamp(self.stamp, stamp), files: files.collect::<Option<_>>()?, ..self.clone() })
	}

	fn has_same_stamps(&self, other: &Folder) -> bool {
		self.stamp == other.stamp && self.files.iter().zip(&other.files).all(|(a, b)| a.stamp == b.stamp)
	}
}

fn compare_folders(folders: &[Folder]) -> Option<Compared> {
	let has_changed = AtomicBool::new(false);
	let chunks: Vec<&[Folder]> = folders.chunks(64).collect();
	let compared = parallel(&chunks, threads(), |chunk| {
		let mut compared = Compared { folders: Vec::new(), is_restamped: false, may_list_others: false };
		for folder in *chunk {
			if has_changed.load(Ordering::Relaxed) {
				return None;
			}
			let Some(found) = folder.restamped() else {
				has_changed.store(true, Ordering::Relaxed);
				return None;
			};
			compared.is_restamped |= !found.has_same_stamps(folder);
			compared.may_list_others |= folder.is_walked && (folder.stamp.is_none() || found.stamp != folder.stamp);
			compared.folders.push(found);
		}
		Some(compared)
	});
	let mut whole = Compared { folders: Vec::new(), is_restamped: false, may_list_others: false };
	for part in compared {
		let part = part?;
		whole.folders.extend(part.folders);
		whole.is_restamped |= part.is_restamped;
		whole.may_list_others |= part.may_list_others;
	}
	Some(whole)
}

pub struct Unchanged {
	pub snapshot: Snapshot,
	pub is_restamped: bool,
}

pub fn compare(snapshot: &Snapshot, root: &str) -> Option<Unchanged> {
	let Compared { folders, mut is_restamped, may_list_others } = compare_folders(&snapshot.folders)?;
	let real_path = |path: &str| tsrs_vfs::osvfs::fs().realpath(path);
	let is_linked_alike = parallel(&snapshot.links.chunks(256).collect::<Vec<_>>(), threads(), |links| {
		links.iter().all(|(path, real)| real_path(path) == *real)
	});
	if is_linked_alike.contains(&false) || !snapshot.linked.iter().all(|(path, kind)| is_kind(path, *kind)) {
		return None;
	}
	let mut rules: Vec<File> = Vec::new();
	let mut has_other_rules = false;
	for rule in &snapshot.rules {
		let stamp = Stamp::of(rule.name);
		let is_same = stamp == rule.stamp && stamp.is_some();
		let print = if is_same { rule.print } else { print_of_rule(rule.name) };
		has_other_rules |= print != rule.print;
		let found = File { stamp: restamp(rule.stamp, stamp), print, ..rule.clone() };
		is_restamped |= found.stamp != rule.stamp;
		rules.push(found);
	}
	if (may_list_others || has_other_rules) && Listing::start(root).finish().print() != snapshot.listing {
		return None;
	}
	let (linked, links) = (snapshot.linked.clone(), snapshot.links.clone());
	let snapshot = Snapshot { folders, linked, links, rules, listing: snapshot.listing };
	Some(Unchanged { snapshot, is_restamped })
}
