use std::sync::{Arc, Mutex, OnceLock};

use rustc_hash::FxHashMap;

use super::errors::Errors;
use super::problems::{Identity, identity_of};
use crate::facts::{FileId, Set};

#[derive(PartialEq, Eq, Hash)]
pub enum Order {
	AfterOthers(FileId),
	Afresh(Vec<FileId>),
}

#[derive(Default)]
pub struct Baseline {
	known: Mutex<FxHashMap<FileId, Set<Identity>>>,
	learned: Mutex<FxHashMap<Order, Arc<OnceLock<()>>>>,
}

impl Baseline {
	pub fn learn(&self, order: Order, errors_before: impl FnOnce() -> Errors) {
		let learned = Arc::clone(self.learned.lock().unwrap().entry(order).or_default());
		learned.get_or_init(|| {
			let errors = errors_before();
			let mut known = self.known.lock().unwrap();
			for (file, own) in errors {
				known.entry(file).or_default().extend(own.into_iter().map(identity_of));
			}
		});
	}

	pub fn only_new(&self, mut errors: Errors) -> Errors {
		let known = self.known.lock().unwrap();
		for (file, own) in &mut errors {
			own.retain(|error| !known.get(file).is_some_and(|known| known.contains(&identity_of(*error))));
		}
		errors.retain(|(_, own)| !own.is_empty());
		errors
	}
}
