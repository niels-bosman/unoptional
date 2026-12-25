use std::hash::{BuildHasher, Hash};

use rustc_hash::FxHashMap;
use xxhash_rust::xxh3::xxh3_64;

use super::bytes::{Reader, Writer};
use crate::facts::{FileId, Key, Set};
use crate::workspace::{Files, is_outside};

pub struct Marks {
	by_file: Vec<u64>,
	files: FxHashMap<u64, FileId>,
}

impl Marks {
	pub fn new(files: &Files) -> Option<Marks> {
		let by_file: Vec<u64> = files.ids().map(|file| xxh3_64(files.name(file).as_bytes())).collect();
		let own: Vec<FileId> = files.ids().filter(|&file| !is_outside(files.name(file))).collect();
		let by_mark: FxHashMap<u64, FileId> = own.iter().map(|&file| (by_file[file.index()], file)).collect();
		(by_mark.len() == own.len()).then_some(Marks { by_file, files: by_mark })
	}

	pub fn of(&self, file: FileId) -> u64 {
		self.by_file[file.index()]
	}
}

pub trait Kept: Sized {
	fn keep(&self, to: &mut Writer, marks: &Marks);
	fn recall(from: &mut Reader, marks: &Marks) -> Option<Self>;
}

impl Kept for FileId {
	fn keep(&self, to: &mut Writer, marks: &Marks) {
		to.fixed(marks.of(*self).to_le_bytes());
	}

	fn recall(from: &mut Reader, marks: &Marks) -> Option<FileId> {
		marks.files.get(&u64::from_le_bytes(from.fixed()?)).copied()
	}
}

impl Kept for Key {
	fn keep(&self, to: &mut Writer, marks: &Marks) {
		self.file.keep(to, marks);
		for number in [u32::from(self.kind), self.pos, self.end] {
			to.number(u64::from(number));
		}
	}

	fn recall(from: &mut Reader, marks: &Marks) -> Option<Key> {
		let file = FileId::recall(from, marks)?;
		let (kind, pos, end) = (from.number()?, from.number()?, from.number()?);
		Some(Key { file, kind: kind as u16, pos: pos as u32, end: end as u32 })
	}
}

impl Kept for &'static str {
	fn keep(&self, to: &mut Writer, _: &Marks) {
		to.text(self);
	}

	fn recall(from: &mut Reader, _: &Marks) -> Option<&'static str> {
		from.text()
	}
}

impl<T: Kept + Eq + Hash> Kept for Set<T> {
	fn keep(&self, to: &mut Writer, marks: &Marks) {
		to.all(self.iter(), |to, item| item.keep(to, marks));
	}

	fn recall(from: &mut Reader, marks: &Marks) -> Option<Set<T>> {
		Some(from.all(|from| T::recall(from, marks))?.into_iter().collect())
	}
}

impl<A: Kept + Eq + Hash, B: Kept, S: BuildHasher + Default> Kept for std::collections::HashMap<A, B, S> {
	fn keep(&self, to: &mut Writer, marks: &Marks) {
		to.all(self.iter(), |to, (from, target)| {
			from.keep(to, marks);
			target.keep(to, marks);
		});
	}

	fn recall(from: &mut Reader, marks: &Marks) -> Option<Self> {
		let items = from.all(|from| Some((A::recall(from, marks)?, B::recall(from, marks)?)))?;
		Some(items.into_iter().collect())
	}
}
