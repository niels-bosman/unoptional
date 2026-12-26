mod earlier;
mod folders;
mod seen;
mod stamp;

use std::sync::LazyLock;

use tsrs_core::collections::SyncMap;
use tsrs_core::tspath;
use tsrs_vfs::{Entries, FileInfo, osvfs};
use xxhash_rust::xxh3::{Xxh3, xxh3_128};

pub use earlier::{Texts, earlier, go_back_to};
pub use seen::{Answer, Read, seen};
pub use stamp::Stamp;

static READ_EARLY: LazyLock<SyncMap<String, String>> = LazyLock::new(SyncMap::default);

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Kind {
	Missing,
	File,
	Folder,
}

pub fn print_of(text: &str) -> u128 {
	xxh3_128(text.as_bytes())
}

pub fn print_of_all<'a>(texts: impl IntoIterator<Item = &'a str>) -> u128 {
	let mut hasher = Xxh3::new();
	for text in texts {
		hasher.update(&(text.len() as u64).to_le_bytes());
		hasher.update(text.as_bytes());
	}
	hasher.digest128()
}

pub fn look_at(path: &str) -> Answer {
	let path = tspath::normalize_path_cow(path);
	if tspath::is_network_path(&path) {
		return Answer { kind: Kind::Missing, is_link: false };
	}
	if let Some(kind) = earlier().and_then(|earlier| earlier.kind_of(&path)) {
		return Answer { kind, is_link: false };
	}
	let mut found = std::fs::symlink_metadata(&*path);
	let is_link = found.as_ref().is_ok_and(|found| found.file_type().is_symlink());
	if is_link {
		found = std::fs::metadata(&*path);
	}
	let kind = match found {
		Ok(found) if found.is_dir() => Kind::Folder,
		Ok(_) => Kind::File,
		Err(_) => Kind::Missing,
	};
	Answer { kind, is_link }
}

pub fn text_at(path: &str) -> Option<String> {
	let text = earlier().and_then(|earlier| earlier.text_of(path));
	text.unwrap_or_else(|| osvfs::fs().read_file(path))
}

pub fn entries_at(path: &str) -> Entries {
	let mut entries = osvfs::fs().get_accessible_entries(path);
	if let Some(earlier) = earlier() {
		earlier.correct(path, &mut entries);
	}
	entries
}

pub fn real_path_at(path: &str) -> String {
	let real = earlier().and_then(|earlier| earlier.real_path(path));
	real.unwrap_or_else(|| osvfs::fs().realpath(path))
}

fn kind_of(path: &str) -> Kind {
	let answer = folders::recall(path).unwrap_or_else(|| look_at(path));
	seen().answer(path, answer);
	answer.kind
}

pub fn is_file(path: &str) -> bool {
	kind_of(path) == Kind::File
}

pub fn is_folder(path: &str) -> bool {
	kind_of(path) == Kind::Folder
}

pub fn read_rule(path: &str) {
	let stamp = Stamp::of(path);
	seen().rule(path, Read { stamp, print: print_of_rule(path) });
}

pub fn print_of_rule(path: &str) -> u128 {
	std::fs::read(path).map_or(0, |bytes| xxh3_128(&bytes))
}

pub fn exists(path: &str) -> bool {
	kind_of(path) != Kind::Missing
}

pub fn read_early(path: &str) -> Option<String> {
	let text = read(path)?;
	READ_EARLY.store(path.to_owned(), text.clone());
	Some(text)
}

pub fn read(path: &str) -> Option<String> {
	if let Some(text) = READ_EARLY.load(path) {
		READ_EARLY.delete(&path.to_owned());
		return Some(text);
	}
	let stamp = if seen().is_watching() { Stamp::of(path) } else { None };
	let text = text_at(path);
	match &text {
		Some(text) if seen().is_watching() => seen().read(path, Read { stamp, print: print_of(text) }),
		None if kind_of(path) == Kind::File => seen().give_up(),
		_ => {}
	}
	text
}

pub fn stat(path: &str) -> Option<FileInfo> {
	seen().give_up();
	osvfs::fs().stat(path)
}

pub fn print_of_entries(entries: &Entries) -> u128 {
	let (files, folders) = (entries.files.iter(), entries.directories.iter());
	print_of_all(files.map(String::as_str).chain(["/"]).chain(folders.map(String::as_str)))
}

pub fn entries(path: &str) -> Entries {
	let entries = entries_at(path);
	seen().listed(path, &entries);
	folders::remember(path, &entries);
	entries
}

pub fn real_path(path: &str) -> String {
	let real = real_path_at(path);
	seen().leads_to(path, &real);
	real
}
