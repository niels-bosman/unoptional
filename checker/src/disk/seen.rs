use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::SystemTime;

use tsrs_core::collections::SyncMap;
use tsrs_vfs::Entries;

use super::{Kind, Stamp, print_of_entries};

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Answer {
	pub kind: Kind,
	pub is_link: bool,
}

#[derive(Clone, Copy)]
pub struct Read {
	pub stamp: Option<Stamp>,
	pub print: u128,
}

#[derive(Clone)]
pub struct Listed {
	pub print: u128,
	pub has_links: bool,
	pub has_rules: bool,
	pub folders: Vec<String>,
}

pub struct Seen {
	pub start: SystemTime,
	pub answers: SyncMap<String, Answer>,
	pub reads: SyncMap<String, Read>,
	pub listed: SyncMap<String, Listed>,
	pub links: SyncMap<String, String>,
	pub rules: SyncMap<String, Read>,
	pub walked: SyncMap<String, ()>,
	is_watching: AtomicBool,
	contradicts: AtomicBool,
	size: AtomicUsize,
}

static SEEN: OnceLock<Seen> = OnceLock::new();

pub fn seen() -> &'static Seen {
	SEEN.get_or_init(|| Seen {
		start: SystemTime::now(),
		answers: SyncMap::default(),
		reads: SyncMap::default(),
		listed: SyncMap::default(),
		links: SyncMap::default(),
		rules: SyncMap::default(),
		walked: SyncMap::default(),
		is_watching: AtomicBool::new(false),
		contradicts: AtomicBool::new(false),
		size: AtomicUsize::new(0),
	})
}

impl Seen {
	pub fn watch(&self) {
		self.is_watching.store(true, Ordering::Relaxed);
	}

	pub fn is_watching(&self) -> bool {
		self.is_watching.load(Ordering::Relaxed)
	}

	pub fn give_up(&self) {
		self.contradicts.store(true, Ordering::Relaxed);
	}

	pub fn is_consistent(&self) -> bool {
		!self.contradicts.load(Ordering::Relaxed)
	}

	pub fn size(&self) -> usize {
		self.size.load(Ordering::Acquire)
	}

	fn remember<V: Clone>(&self, map: &SyncMap<String, V>, path: &str, value: V, is_same: impl Fn(&V, &V) -> bool) {
		if !self.is_watching() {
			return;
		}
		let known = map.load(path).unwrap_or_else(|| {
			let (known, was_known) = map.load_or_store(path.to_owned(), value.clone());
			self.size.fetch_add(usize::from(!was_known), Ordering::Release);
			known
		});
		if !is_same(&known, &value) {
			self.give_up();
		}
	}

	pub fn answer(&self, path: &str, answer: Answer) {
		self.remember(&self.answers, path, answer, |known, new| known == new);
	}

	pub fn read(&self, path: &str, read: Read) {
		self.remember(&self.reads, path, read, |known, new| known.print == new.print);
	}

	pub fn rule(&self, path: &str, rule: Read) {
		self.remember(&self.rules, path, rule, |known, new| known.print == new.print);
	}

	pub fn walked(&self, folder: &str) {
		self.remember(&self.walked, folder, (), |(), ()| true);
	}

	pub fn listed(&self, path: &str, entries: &Entries) {
		let listed = Listed {
			print: print_of_entries(entries),
			has_links: entries.symlinks.as_ref().is_none_or(|links| !links.is_empty()),
			has_rules: entries.files.iter().any(|name| name == ".gitignore"),
			folders: entries.directories.clone(),
		};
		self.remember(&self.listed, path, listed, |known, new| known.print == new.print);
	}

	pub fn leads_to(&self, path: &str, real: &str) {
		self.remember(&self.links, path, real.to_owned(), |known, new| known == new);
	}
}
