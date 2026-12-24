mod relations;
mod words;

use rustc_hash::FxHashSet;

pub use relations::{Relation, follow_all, merge, relate, related};
pub use words::{words_in, words_in_code_blocks, words_outside_inline_code};

#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub struct FileId(pub u32);

impl FileId {
	pub fn index(self) -> usize {
		self.0 as usize
	}
}

pub const UNKNOWN_FILE: FileId = FileId(0);

const COMPONENT: u16 = u16::MAX;

const FILE: u16 = u16::MAX - 1;

const SITE: u16 = u16::MAX - 2;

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
}

pub type Set<T> = FxHashSet<T>;
