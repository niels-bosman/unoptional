use std::sync::Mutex;

use rustc_hash::FxHashMap;

use super::bytes::{Reader, Writer};
use crate::facts::Set;

type Entry = (u128, Vec<u8>);

#[derive(Default)]
pub struct Store {
	known: FxHashMap<u128, &'static [u8]>,
	used: Mutex<Set<u128>>,
	new: Mutex<Vec<Entry>>,
}

impl Store {
	pub fn read(from: Option<Reader>) -> Store {
		let entry = |from: &mut Reader| Some((u128::from_le_bytes(from.fixed()?), from.bytes()?));
		let known = from.and_then(|mut from| from.all(entry)).unwrap_or_default();
		Store { known: known.into_iter().collect(), ..Store::default() }
	}

	pub fn recall<T>(&self, print: u128, read: impl FnOnce(&mut Reader) -> Option<T>) -> Option<T> {
		let mut from = Reader::of(self.known.get(&print)?);
		let found = read(&mut from)?;
		self.used.lock().unwrap().insert(print);
		Some(found)
	}

	pub fn keep(&self, print: u128, content: Writer) {
		self.new.lock().unwrap().push((print, content.content()));
	}

	pub fn write(&self, to: &mut Writer) {
		let (used, new) = (self.used.lock().unwrap(), self.new.lock().unwrap());
		let used = used.iter().map(|print| (*print, self.known[print]));
		let entries: Vec<(u128, &[u8])> =
			used.chain(new.iter().map(|(print, content)| (*print, &content[..]))).collect();
		to.all(entries.into_iter(), |to, (print, content)| {
			to.fixed(print.to_le_bytes());
			to.bytes(content);
		});
	}
}
