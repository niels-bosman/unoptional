use std::ops::Range;

#[derive(Clone, Default)]
pub struct Marks(Vec<u64>);

impl Marks {
	pub fn new(nodes: usize) -> Marks {
		Marks(vec![0; nodes / 64 + 1])
	}

	pub fn has(&self, node: u32) -> bool {
		self.0[node as usize / 64] & (1 << (node % 64)) != 0
	}

	pub fn has_any(&self, nodes: Range<u32>) -> bool {
		let (first, last) = (nodes.start as usize / 64, nodes.end as usize / 64);
		let (after_start, before_end) = (u64::MAX << (nodes.start % 64), !(u64::MAX << (nodes.end % 64)));
		if first == last {
			return self.0[first] & after_start & before_end != 0;
		}
		self.0[first] & after_start != 0
			|| self.0[first + 1..last].iter().any(|&word| word != 0)
			|| self.0[last] & before_end != 0
	}

	pub fn add(&mut self, node: u32) -> bool {
		let is_new = !self.has(node);
		self.0[node as usize / 64] |= 1 << (node % 64);
		is_new
	}

	pub fn add_all(&mut self, others: &Marks) {
		self.0.iter_mut().zip(&others.0).for_each(|(word, other)| *word |= other);
	}
}
