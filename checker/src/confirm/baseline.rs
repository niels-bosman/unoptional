use std::sync::{Arc, Mutex, OnceLock};

use rustc_hash::FxHashMap;
use tsrs_ast::Diagnostic;
use tsrs_core::P;

use super::problems::{Identity, identity_of};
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
	pub fn learn(&self, file: FileId, piece: Piece, errors_before: impl FnOnce() -> Vec<P<Diagnostic>>) {
		let known = Arc::clone(self.known.lock().unwrap().entry(file).or_default().entry(piece).or_default());
		known.get_or_init(|| errors_before().into_iter().map(identity_of).collect());
	}

	pub fn only_new(&self, file: FileId, mut errors: Vec<P<Diagnostic>>) -> Vec<P<Diagnostic>> {
		let known = self.known.lock().unwrap();
		let before: Vec<&Set<Identity>> =
			known.get(&file).into_iter().flat_map(FxHashMap::values).filter_map(|piece| piece.get()).collect();
		errors.retain(|error| !before.iter().any(|before| before.contains(&identity_of(*error))));
		errors
	}
}
