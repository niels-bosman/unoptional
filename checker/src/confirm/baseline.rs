use std::sync::{Arc, Mutex, OnceLock};

use rustc_hash::FxHashMap;
use tsrs_ast::Diagnostic;
use tsrs_core::P;

use super::errors::Errors;
use super::problems::{Identity, identity_of};
use crate::facts::{FileId, Set};

#[derive(Default)]
pub struct Baseline {
	known: Mutex<FxHashMap<FileId, Arc<OnceLock<Set<Identity>>>>>,
}

impl Baseline {
	pub fn learn(&self, file: FileId, errors_before: impl FnOnce() -> Vec<P<Diagnostic>>) {
		let known = Arc::clone(self.known.lock().unwrap().entry(file).or_default());
		known.get_or_init(|| errors_before().into_iter().map(identity_of).collect());
	}

	pub fn only_new(&self, mut errors: Errors) -> Errors {
		let known = self.known.lock().unwrap();
		for (file, own) in &mut errors {
			let before = known.get(file).and_then(|known| known.get());
			own.retain(|error| !before.is_some_and(|before| before.contains(&identity_of(*error))));
		}
		errors.retain(|(_, own)| !own.is_empty());
		errors
	}
}
