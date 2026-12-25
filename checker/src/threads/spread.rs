use std::sync::{Condvar, Mutex};
use std::time::Duration;

use super::board::{Block, Board, Found};
use super::lanes::Lanes;
use super::on_threads;

const PATIENCE: Duration = Duration::from_millis(10);

pub struct Place {
	pub queue: usize,
	pub at: usize,
	pub lane: u32,
}

fn wait_for_block(
	board: &Mutex<Board>,
	changed: &Condvar,
	cost_of: impl Fn(usize) -> u64,
) -> Option<(usize, usize, Option<u32>)> {
	let mut board = board.lock().unwrap();
	loop {
		match board.find(&cost_of) {
			Found::Block { at, queue, lane } => return Some((at, queue, lane)),
			Found::Nothing => return None,
			Found::NothingYet => board = changed.wait_timeout(board, PATIENCE).unwrap().0,
		}
	}
}

pub fn spread<L: Send, O: Default + Send>(
	blocks: Vec<Block>,
	lanes: &Lanes<L>,
	micros_to_warm_up: impl Fn(usize) -> u64 + Sync,
	work: impl Fn(&Place, &mut L, &mut O, &dyn Fn(Vec<Block>)) + Sync,
	finished: impl Fn(usize, &dyn Fn(Vec<Block>)) + Sync,
) -> Vec<O> {
	let mut board = Board::default();
	board.add(blocks);
	let (board, changed) = (Mutex::new(board), Condvar::new());
	let outputs = Mutex::new(Vec::new());
	let take = |block: usize| board.lock().unwrap().take(block);
	let add = |blocks| {
		board.lock().unwrap().add(blocks);
		changed.notify_all();
	};
	let close = |queue: usize| {
		finished(queue, &add);
		board.lock().unwrap().close(queue);
		changed.notify_all();
	};

	on_threads(lanes.threads, || {
		let mut output = O::default();
		let cost_of = |queue: usize| if lanes.has_idle(queue) { 0 } else { micros_to_warm_up(queue) };
		while let Some((block, queue, wanted)) = wait_for_block(&board, &changed, cost_of) {
			let was_last = lanes.with(queue, wanted, |number, lane| {
				let mut was_last = false;
				while let Some(item) = take(block) {
					work(&Place { queue, at: item.at, lane: number }, lane, &mut output, &add);
					was_last = board.lock().unwrap().finish_item(queue);
				}
				was_last
			});
			if was_last {
				close(queue);
			}
		}
		outputs.lock().unwrap().push(output);
	});
	outputs.into_inner().unwrap()
}
