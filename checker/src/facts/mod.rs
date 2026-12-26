mod relations;
mod words;

use rustc_hash::FxHashSet;

pub use relations::{Relation, follow_all, merge, relate, related};
pub use words::{components_shown_in_comments, words_in, words_in_code_blocks, words_outside_inline_code};

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub struct FileId(pub u32);

impl FileId {
	pub fn index(self) -> usize {
		self.0 as usize
	}
}

const COMPONENT: u16 = u16::MAX;

const FILE: u16 = u16::MAX - 1;

const SITE: u16 = u16::MAX - 2;

const TOLD: u16 = 1 << 11;

const RESULTS: u16 = 1 << 12;

const ITEMS: u16 = 1 << 13;

const NAMES: u16 = 1 << 14;

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub struct Key {
	pub file: FileId,
	pub kind: u16,
	pub pos: u32,
	pub end: u32,
}

impl Key {
	pub fn component(file: FileId) -> Key {
		Key { file, kind: COMPONENT, pos: 0, end: 0 }
	}
	pub fn file(file: FileId) -> Key {
		Key { file, kind: FILE, pos: 0, end: 0 }
	}
	pub fn site(file: FileId, pos: u32) -> Key {
		Key { file, kind: SITE, pos, end: 0 }
	}
	pub fn as_items(self) -> Key {
		Key { kind: self.kind | ITEMS, ..self }
	}
	pub fn as_name(self) -> Key {
		Key { kind: self.kind | NAMES, ..self }
	}
	pub fn as_results(self) -> Key {
		Key { kind: self.kind | RESULTS, ..self }
	}
	pub fn as_told(self) -> Key {
		Key { kind: self.kind | TOLD, ..self }
	}
	pub fn is_items(self) -> bool {
		self.kind < SITE && self.kind & ITEMS != 0
	}
	pub fn is_name(self) -> bool {
		self.kind < SITE && self.kind & NAMES != 0
	}
	pub fn is_results(self) -> bool {
		self.kind < SITE && self.kind & RESULTS != 0
	}
	pub fn is_told(self) -> bool {
		self.kind < SITE && self.kind & TOLD != 0
	}
	pub fn of_node(self) -> Key {
		if self.kind < SITE { Key { kind: self.kind & !(ITEMS | NAMES | RESULTS | TOLD), ..self } } else { self }
	}
}

pub type Set<T> = FxHashSet<T>;
