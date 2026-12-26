use std::collections::BTreeMap;
use std::sync::OnceLock;

use rustc_hash::FxHashMap;
use tsrs_core::collections::SyncMap;
use tsrs_vfs::Entries;

use super::Kind;
use crate::facts::Set;
use crate::workspace::{base_name, folder_of, real_path};

pub type Texts = FxHashMap<String, Option<String>>;

pub struct Earlier {
	texts: Texts,
	folders: FxHashMap<String, BTreeMap<String, Kind>>,
	names: Set<String>,
	real_folders: SyncMap<String, String>,
}

static EARLIER: OnceLock<Earlier> = OnceLock::new();

pub fn earlier() -> Option<&'static Earlier> {
	EARLIER.get()
}

pub fn go_back_to(texts: Texts) {
	EARLIER.get_or_init(|| Earlier::new(texts));
}

fn is_folder_now(path: &str) -> bool {
	std::fs::symlink_metadata(path).is_ok_and(|found| found.is_dir())
}

impl Earlier {
	fn new(texts: Texts) -> Earlier {
		let mut folders: FxHashMap<String, BTreeMap<String, Kind>> = FxHashMap::default();
		let mut hold = |path: &str, kind| {
			folders.entry(folder_of(path).to_owned()).or_default().insert(base_name(path).to_owned(), kind);
		};
		for file in texts.iter().filter(|(_, text)| text.is_none()).map(|(file, _)| file) {
			hold(file, Kind::Missing);
		}
		for file in texts.iter().filter(|(_, text)| text.is_some()).map(|(file, _)| file) {
			hold(file, Kind::File);
			let mut folder = folder_of(file);
			while folder.contains('/') && !is_folder_now(folder) {
				hold(folder, Kind::Folder);
				folder = folder_of(folder);
			}
		}
		let names = folders.values().flat_map(BTreeMap::keys).cloned().collect();
		Earlier { texts, folders, names, real_folders: SyncMap::default() }
	}

	fn held(&self, place: &str) -> Option<Kind> {
		self.folders.get(folder_of(place))?.get(base_name(place)).copied()
	}

	fn real_folder(&self, folder: &str) -> String {
		if !folder.contains('/') {
			return folder.to_owned();
		}
		if let Some(real) = self.real_folders.load(folder) {
			return real;
		}
		let place = format!("{}/{}", self.real_folder(folder_of(folder)), base_name(folder));
		let real = if self.held(&place).is_some() { place } else { real_path(&place) };
		self.real_folders.load_or_store(folder.to_owned(), real).0
	}

	fn place_of(&self, path: &str) -> Option<String> {
		let name = base_name(path);
		self.names.contains(name).then(|| format!("{}/{name}", self.real_folder(folder_of(path))))
	}

	pub fn kind_of(&self, path: &str) -> Option<Kind> {
		self.held(&self.place_of(path)?)
	}

	pub fn text_of(&self, path: &str) -> Option<Option<String>> {
		self.texts.get(&self.place_of(path)?).cloned()
	}

	pub fn real_path(&self, path: &str) -> Option<String> {
		self.place_of(path).filter(|place| self.held(place).is_some_and(|kind| kind != Kind::Missing))
	}

	pub fn has_other_entries(&self, folder: &str) -> bool {
		self.folders.contains_key(&self.real_folder(folder))
	}

	pub fn correct(&self, folder: &str, entries: &mut Entries) {
		let Some(names) = self.folders.get(&self.real_folder(folder)) else { return };
		let is_same = |name: &String| !names.contains_key(name);
		entries.files.retain(is_same);
		entries.directories.retain(is_same);
		if let Some(links) = &mut entries.symlinks {
			links.retain(is_same);
		}
		let of_kind = |wanted| names.iter().filter(move |(_, kind)| **kind == wanted).map(|(name, _)| name.clone());
		entries.files.extend(of_kind(Kind::File));
		entries.directories.extend(of_kind(Kind::Folder));
		entries.files.sort_unstable();
		entries.directories.sort_unstable();
	}

	pub fn files(&self, root: &str, now: Vec<String>) -> Vec<String> {
		let is_inside = |file: &&String| file.strip_prefix(root).is_some_and(|rest| rest.starts_with('/'));
		let then = self.texts.iter().filter(|(_, text)| text.is_some()).map(|(file, _)| file).filter(is_inside);
		now.into_iter().filter(|file| !self.texts.contains_key(file)).chain(then.cloned()).collect()
	}
}
