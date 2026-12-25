use std::sync::{Arc, Mutex, OnceLock};

use rustc_hash::FxHashMap;

use super::problems::{Identity, Problem};
use crate::facts::{FileId, Set};

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Piece {
	Whole,
	Statement(usize),
}

type Known = FxHashMap<FileId, FxHashMap<Piece, Arc<OnceLock<Set<Identity>>>>>;

#[derive(Default)]
pub struct Baseline {
	known: Mutex<Known>,
}

impl Baseline {
	pub fn learn(&self, file: FileId, piece: Piece, problems_before: impl FnOnce() -> Vec<Problem>) {
		let known = Arc::clone(self.known.lock().unwrap().entry(file).or_default().entry(piece).or_default());
		known.get_or_init(|| problems_before().into_iter().map(|problem| problem.identity).collect());
	}

	pub fn knows(&self, file: FileId, piece: Piece) -> bool {
		let known = self.known.lock().unwrap();
		known.get(&file).and_then(|pieces| pieces.get(&piece)).is_some_and(|piece| piece.get().is_some())
	}

	pub fn only_new(&self, file: FileId, mut problems: Vec<Problem>) -> Vec<Problem> {
		let known = self.known.lock().unwrap();
		let before: Vec<&Set<Identity>> =
			known.get(&file).into_iter().flat_map(FxHashMap::values).filter_map(|piece| piece.get()).collect();
		problems.retain(|problem| !before.iter().any(|before| before.contains(&problem.identity)));
		problems
	}
}
