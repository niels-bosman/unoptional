use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use rustc_hash::FxHashMap;

use super::memory::{checkers_that_fit, has_room};
use super::threads;

type Numbered<L> = (u32, L);

pub struct Lanes<'a, L> {
	make: Box<dyn Fn(usize) -> L + Send + Sync + 'a>,
	idle: Mutex<FxHashMap<usize, Vec<Numbered<L>>>>,
	made: AtomicU32,
	memory: usize,
	pub(super) threads: usize,
}

impl<'a, L> Lanes<'a, L> {
	pub fn new(memory: usize, make: impl Fn(usize) -> L + Send + Sync + 'a) -> Lanes<'a, L> {
		let threads = threads().min(checkers_that_fit(memory));
		Lanes { make: Box::new(make), idle: Mutex::default(), made: AtomicU32::new(0), memory, threads }
	}

	pub(super) fn has_idle(&self, queue: usize) -> bool {
		self.idle.lock().unwrap().get(&queue).is_some_and(|idle| !idle.is_empty())
	}

	fn borrow(&self, queue: usize, wanted: Option<u32>) -> Numbered<L> {
		let mut all = self.idle.lock().unwrap();
		let idle = all.entry(queue).or_default();
		let known = idle.iter().position(|(number, _)| Some(*number) == wanted);
		let found = known.map(|at| idle.swap_remove(at)).or_else(|| idle.pop());
		if let Some(found) = found {
			return found;
		}
		let replaced = if has_room(self.memory) { None } else { all.values_mut().find_map(Vec::pop) };
		drop(all);
		drop(replaced);
		(self.made.fetch_add(1, Ordering::Relaxed), (self.make)(queue))
	}

	pub fn with<R>(&self, queue: usize, wanted: Option<u32>, work: impl FnOnce(u32, &mut L) -> R) -> R {
		let (number, mut lane) = self.borrow(queue, wanted);
		let result = work(number, &mut lane);
		if let Some(idle) = self.idle.lock().unwrap().get_mut(&queue) {
			idle.push((number, lane));
		}
		result
	}

	pub fn close(&self, queue: usize) {
		let closed = self.idle.lock().unwrap().remove(&queue);
		drop(closed);
	}

	pub fn make_room(&self) {
		while checkers_that_fit(self.memory) < threads() {
			let mut all = self.idle.lock().unwrap();
			let spare = all.values_mut().filter(|idle| idle.len() > 1).max_by_key(|idle| idle.len());
			let Some(closed) = spare.and_then(Vec::pop) else { return };
			drop(all);
			drop(closed);
		}
	}
}
