use std::collections::VecDeque;
use std::time::Instant;

use rustc_hash::FxHashMap;

const MICROS_WORTH_SHARING: u64 = 2_000;

pub struct Item {
	pub at: usize,
	pub micros: u64,
}

pub struct Block {
	pub queue: usize,
	pub items: VecDeque<Item>,
	pub lane: Option<u32>,
}

struct Current {
	start: Instant,
	planned: u64,
}

struct Shared {
	block: Block,
	left: u64,
	is_taken: bool,
	current: Current,
}

enum Share {
	Half,
	All,
}

pub enum Found {
	Block { at: usize, queue: usize, lane: Option<u32> },
	NothingYet,
	Nothing,
}

pub struct Board {
	micros_to_warm_up: u64,
	blocks: Vec<Shared>,
	open: FxHashMap<usize, usize>,
}

impl Shared {
	fn new(block: Block, is_taken: bool) -> Shared {
		let left = block.items.iter().map(|item| item.micros).sum();
		Shared { left, block, is_taken, current: Current { start: Instant::now(), planned: 0 } }
	}

	fn left_of_current(&self) -> u64 {
		let spent = self.current.start.elapsed().as_micros() as u64;
		if spent > self.current.planned { spent } else { self.current.planned - spent }
	}

	fn gain_of_sharing(&self, cost: u64) -> (u64, Share) {
		let (left, current) = (self.left, self.left_of_current());
		let half =
			if self.block.items.len() < 2 { 0 } else { (left / 2).min((current + left / 2).saturating_sub(cost)) };
		let all = left.min(current.saturating_sub(cost));
		if all > half { (all, Share::All) } else { (half, Share::Half) }
	}

	fn gain(&self, cost: u64, micros_to_warm_up: u64) -> u64 {
		if self.block.items.is_empty() {
			0
		} else if self.is_taken {
			self.gain_of_sharing(cost).0.saturating_sub(MICROS_WORTH_SHARING)
		} else {
			self.left + micros_to_warm_up + 1
		}
	}

	fn split(&mut self, share: &Share) -> Shared {
		let (mut count, mut kept) = (0, 0);
		for item in self.block.items.iter().take_while(|_| matches!(share, Share::Half)) {
			if count > 0 && kept + item.micros > self.left / 2 {
				break;
			}
			kept += item.micros;
			count += 1;
		}
		self.left = kept;
		let items = self.block.items.split_off(count);
		Shared::new(Block { items, lane: None, ..self.block }, true)
	}
}

impl Board {
	pub fn new(micros_to_warm_up: u64) -> Board {
		Board { micros_to_warm_up, blocks: Vec::new(), open: FxHashMap::default() }
	}

	pub fn add(&mut self, blocks: Vec<Block>) {
		for block in blocks.into_iter().filter(|block| !block.items.is_empty()) {
			*self.open.entry(block.queue).or_default() += block.items.len();
			self.blocks.push(Shared::new(block, false));
		}
	}

	pub fn find(&mut self, has_idle_lane: impl Fn(usize) -> bool) -> Found {
		let micros_to_warm_up = self.micros_to_warm_up;
		let cost_of = |queue: usize| if has_idle_lane(queue) { 0 } else { micros_to_warm_up };
		let gain_of = |shared: &Shared| shared.gain(cost_of(shared.block.queue), micros_to_warm_up);
		let gains = self.blocks.iter().enumerate().map(|(at, shared)| (gain_of(shared), at));
		let Some((_, at)) = gains.max().filter(|(gain, _)| *gain > 0) else {
			return if self.open.is_empty() { Found::Nothing } else { Found::NothingYet };
		};
		let shared = &mut self.blocks[at];
		let queue = shared.block.queue;
		if !shared.is_taken {
			shared.is_taken = true;
			return Found::Block { at, queue, lane: shared.block.lane };
		}
		let (_, share) = shared.gain_of_sharing(cost_of(queue));
		let rest = shared.split(&share);
		self.blocks.push(rest);
		Found::Block { at: self.blocks.len() - 1, queue, lane: None }
	}

	pub fn take(&mut self, at: usize) -> Option<Item> {
		let shared = &mut self.blocks[at];
		let item = shared.block.items.pop_front()?;
		shared.left -= item.micros;
		shared.current = Current { start: Instant::now(), planned: item.micros };
		Some(item)
	}

	pub fn finish_item(&mut self, queue: usize) -> bool {
		let open = self.open.get_mut(&queue).expect("a queue stays open until its last item is done");
		*open -= 1;
		*open == 0
	}

	pub fn close(&mut self, queue: usize) {
		self.open.remove(&queue);
	}
}
