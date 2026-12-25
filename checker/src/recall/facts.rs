use rustc_hash::FxHashMap;

use super::bytes::Writer;
use crate::facts::FileId;

#[derive(Default)]
pub struct Facts {
	prints: FxHashMap<FileId, u128>,
}

impl Facts {
	pub fn add(&mut self, file: FileId, fact: &Writer) {
		let print = self.prints.entry(file).or_default();
		*print = print.wrapping_add(fact.print());
	}

	pub fn extend(&mut self, others: Facts) {
		for (file, print) in others.prints {
			let known = self.prints.entry(file).or_default();
			*known = known.wrapping_add(print);
		}
	}

	pub fn at(&self, file: FileId) -> u128 {
		self.prints.get(&file).copied().unwrap_or_default()
	}
}
