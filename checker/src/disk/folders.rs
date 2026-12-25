use std::sync::{Arc, LazyLock};

use rustc_hash::FxHashMap;
use tsrs_core::collections::SyncMap;
use tsrs_vfs::Entries;

use super::{Answer, Kind, seen};

struct Entry {
	name: String,
	answer: Answer,
}

#[derive(Default)]
struct Folder {
	entries: FxHashMap<String, Option<Entry>>,
	is_ascii: bool,
}

static FOLDERS: LazyLock<SyncMap<String, Arc<Folder>>> = LazyLock::new(SyncMap::default);

pub fn remember(path: &str, listed: &Entries) {
	let Some(links) = &listed.symlinks else { return };
	let files = listed.files.iter().map(|name| (name, Kind::File));
	let folders = listed.directories.iter().map(|name| (name, Kind::Folder));
	let mut folder = Folder { is_ascii: true, ..Folder::default() };
	for (name, kind) in files.chain(folders) {
		let entry = Entry { name: name.clone(), answer: Answer { kind, is_link: links.contains(name) } };
		folder.is_ascii &= name.is_ascii();
		folder.entries.entry(name.to_ascii_lowercase()).and_modify(|other| *other = None).or_insert(Some(entry));
	}
	FOLDERS.store(path.to_owned(), Arc::new(folder));
}

fn is_plain(name: &str) -> bool {
	!name.ends_with('.') && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || b"-_.@+".contains(&byte))
}

pub fn recall(path: &str) -> Option<Answer> {
	let (folder, name) = path.rsplit_once('/')?;
	let folder = FOLDERS.load(folder)?;
	match folder.entries.get(&name.to_ascii_lowercase()) {
		Some(entry) => entry.as_ref().filter(|entry| entry.name == name).map(|entry| entry.answer),
		None => {
			let is_certain = folder.is_ascii && !folder.entries.is_empty() && !name.is_empty() && is_plain(name);
			(is_certain && !seen().is_watching()).then_some(Answer { kind: Kind::Missing, is_link: false })
		}
	}
}
