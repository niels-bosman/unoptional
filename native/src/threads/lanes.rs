use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};

use rustc_hash::FxHashMap;

type Numbered<L> = (u32, L);

pub struct Lanes<'a, L> {
	make: Box<dyn Fn(usize) -> L + Send + Sync + 'a>,
	idle: Mutex<FxHashMap<usize, Vec<Numbered<L>>>>,
	made: AtomicU32,
}

impl<'a, L> Lanes<'a, L> {
	pub fn new(make: impl Fn(usize) -> L + Send + Sync + 'a) -> Lanes<'a, L> {
		Lanes { make: Box::new(make), idle: Mutex::default(), made: AtomicU32::new(0) }
	}

	pub(super) fn has_idle(&self, queue: usize) -> bool {
		self.idle.lock().unwrap().get(&queue).is_some_and(|idle| !idle.is_empty())
	}

	fn borrow(&self, queue: usize, wanted: Option<u32>) -> Numbered<L> {
		let mut all = self.idle.lock().unwrap();
		let idle = all.entry(queue).or_default();
		let known = idle.iter().position(|(number, _)| Some(*number) == wanted);
		let found = known.map(|at| idle.swap_remove(at)).or_else(|| idle.pop());
		drop(all);
		found.unwrap_or_else(|| (self.made.fetch_add(1, Ordering::Relaxed), (self.make)(queue)))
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
}
