mod board;
mod lanes;
mod memory;
mod spread;

use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread::{Builder, Scope, ScopedJoinHandle, available_parallelism, scope};

pub use board::{Block, Item};
pub use lanes::Lanes;
pub use memory::checkers_that_fit;
pub use spread::{Place, spread};

const STACK: usize = 512 << 20;

pub fn threads() -> usize {
	available_parallelism().map_or(4, usize::from)
}

pub fn on_large_stack<'scope, R: Send + 'scope>(
	scope: &'scope Scope<'scope, '_>,
	work: impl FnOnce() -> R + Send + 'scope,
) -> ScopedJoinHandle<'scope, R> {
	Builder::new().stack_size(STACK).spawn_scoped(scope, work).expect("the system can start a thread")
}

pub fn with_large_stack<R: Send>(work: impl FnOnce() -> R + Send) -> R {
	scope(|scope| on_large_stack(scope, work).join().expect("a panic ends the program"))
}

pub fn both<A: Send, B: Send>(first: impl FnOnce() -> A + Send, second: impl FnOnce() -> B + Send) -> (A, B) {
	scope(|scope| {
		let first = on_large_stack(scope, first);
		let second = second();
		(first.join().expect("a panic ends the program"), second)
	})
}

fn on_threads(count: usize, work: impl Fn() + Sync) {
	scope(|scope| {
		for _ in 0..count {
			on_large_stack(scope, &work);
		}
	});
}

pub fn parallel<T: Sync, R: Send>(items: &[T], count: usize, work: impl Fn(&T) -> R + Sync) -> Vec<R> {
	let next = AtomicUsize::new(0);
	let results: Vec<Mutex<Option<R>>> = items.iter().map(|_| Mutex::new(None)).collect();
	on_threads(count.min(items.len()), || {
		loop {
			let at = next.fetch_add(1, Ordering::Relaxed);
			let Some(item) = items.get(at) else { break };
			*results[at].lock().unwrap() = Some(work(item));
		}
	});
	results.into_iter().filter_map(|result| result.into_inner().unwrap()).collect()
}
