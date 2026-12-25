const UNSEEN: u32 = u32::MAX;

#[derive(Default)]
pub struct Edges {
	ends: Vec<u32>,
	pub targets: Vec<u32>,
}

pub struct Groups {
	pub of: Vec<u32>,
	pub nodes: Vec<u32>,
	pub ends: Vec<u32>,
}

struct Search<'a> {
	edges: &'a Edges,
	order: Vec<u32>,
	earliest: Vec<u32>,
	open: Vec<u32>,
	path: Vec<(u32, u32)>,
	seen: u32,
	groups: Groups,
}

impl Edges {
	fn nodes(&self) -> usize {
		self.ends.len()
	}

	pub fn of(&self, node: u32) -> &[u32] {
		let start = node.checked_sub(1).map_or(0, |before| self.ends[before as usize]);
		&self.targets[start as usize..self.ends[node as usize] as usize]
	}

	pub fn close(&mut self) {
		self.ends.push(self.targets.len() as u32);
	}

	pub fn append(&mut self, other: &Edges) {
		let before = self.targets.len() as u32;
		self.targets.extend(&other.targets);
		self.ends.extend(other.ends.iter().map(|end| end + before));
	}
}

impl Search<'_> {
	fn enter(&mut self, node: u32) {
		let at = node as usize;
		(self.order[at], self.earliest[at]) = (self.seen, self.seen);
		self.seen += 1;
		self.open.push(node);
		self.path.push((node, 0));
	}

	fn leave(&mut self, node: u32) {
		let earliest = self.earliest[node as usize];
		self.path.pop();
		if let Some(&(user, _)) = self.path.last() {
			let known = &mut self.earliest[user as usize];
			*known = earliest.min(*known);
		}
		if earliest == self.order[node as usize] {
			let start = self.open.iter().rposition(|&open| open == node).unwrap_or(0);
			let group = self.groups.ends.len() as u32;
			for member in self.open.drain(start..) {
				self.groups.of[member as usize] = group;
				self.groups.nodes.push(member);
			}
			self.groups.ends.push(self.groups.nodes.len() as u32);
		}
	}

	fn follow(&mut self, start: u32) {
		self.enter(start);
		while let Some((node, at)) = self.path.last_mut() {
			let node = *node;
			let Some(&next) = self.edges.of(node).get(*at as usize) else {
				self.leave(node);
				continue;
			};
			*at += 1;
			if self.order[next as usize] == UNSEEN {
				self.enter(next);
			} else if self.groups.of[next as usize] == UNSEEN {
				let known = &mut self.earliest[node as usize];
				*known = self.order[next as usize].min(*known);
			}
		}
	}
}

impl Groups {
	pub fn new(edges: &Edges) -> Groups {
		let count = edges.nodes();
		let groups = Groups { of: vec![UNSEEN; count], nodes: Vec::with_capacity(count), ends: Vec::new() };
		let (order, earliest) = (vec![UNSEEN; count], vec![UNSEEN; count]);
		let mut search = Search { edges, order, earliest, open: Vec::new(), path: Vec::new(), seen: 0, groups };
		for node in 0..count as u32 {
			if search.order[node as usize] == UNSEEN {
				search.follow(node);
			}
		}
		search.groups
	}

	pub fn all(&self) -> impl Iterator<Item = &[u32]> {
		let mut start = 0;
		self.ends.iter().map(move |&end| {
			let from = std::mem::replace(&mut start, end as usize);
			&self.nodes[from..end as usize]
		})
	}
}
