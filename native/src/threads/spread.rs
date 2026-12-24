use std::sync::{Condvar, Mutex};
use std::time::Duration;

use super::board::{Block, Board, Found};
use super::lanes::Lanes;
use super::{on_threads, threads};

const PATIENCE: Duration = Duration::from_millis(10);

pub struct Place {
	pub queue: usize,
	pub at: usize,
	pub lane: u32,
}

fn wait_for_block(
	board: &Mutex<Board>,
	changed: &Condvar,
	has_idle_lane: impl Fn(usize) -> bool,
) -> Option<(usize, usize, Option<u32>)> {
	let mut board = board.lock().unwrap();
	loop {
		match board.find(&has_idle_lane) {
			Found::Block { at, queue, lane } => return Some((at, queue, lane)),
			Found::Nothing => return None,
			Found::NothingYet => board = changed.wait_timeout(board, PATIENCE).unwrap().0,
		}
	}
}

pub fn spread<L: Send, O: Default + Send>(
	blocks: Vec<Block>,
	lanes: &Lanes<L>,
	micros_to_warm_up: u64,
	work: impl Fn(&Place, &mut L, &mut O) + Sync,
	finished: impl Fn(usize, &dyn Fn(Vec<Block>)) + Sync,
) -> Vec<O> {
	let mut board = Board::new(micros_to_warm_up);
	board.add(blocks);
	let (board, changed) = (Mutex::new(board), Condvar::new());
	let outputs = Mutex::new(Vec::new());
	let take = |block: usize| board.lock().unwrap().take(block);
	let close = |queue: usize| {
		finished(queue, &|blocks| {
			board.lock().unwrap().add(blocks);
			changed.notify_all();
		});
		board.lock().unwrap().close(queue);
		changed.notify_all();
	};

	on_threads(threads(), || {
		let mut output = O::default();
		while let Some((block, queue, wanted)) = wait_for_block(&board, &changed, |queue| lanes.has_idle(queue)) {
			let was_last = lanes.with(queue, wanted, |number, lane| {
				let mut was_last = false;
				while let Some(item) = take(block) {
					work(&Place { queue, at: item.at, lane: number }, lane, &mut output);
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
