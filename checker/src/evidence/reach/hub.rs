use super::graph::Graph;
use super::marks::Marks;

const CLOSED: u32 = u32::MAX;

pub struct Hub {
	pub members: Marks,
	pub reached: Marks,
}

struct Search<'a> {
	graph: &'a Graph,
	entered: u32,
	order: Vec<u32>,
	lowest: Vec<u32>,
	open: Vec<u32>,
	path: Vec<(u32, usize)>,
	largest: Vec<u32>,
}

impl Search<'_> {
	fn enter(&mut self, node: u32) {
		self.entered += 1;
		self.order[node as usize] = self.entered;
		self.lowest[node as usize] = self.entered;
		self.open.push(node);
		self.path.push((node, 0));
	}

	fn lower(&mut self, node: u32, to: u32) {
		let lowest = &mut self.lowest[node as usize];
		*lowest = to.min(*lowest);
	}

	fn leave(&mut self, node: u32) {
		self.path.pop();
		let lowest = self.lowest[node as usize];
		if let Some(&(before, _)) = self.path.last() {
			self.lower(before, lowest);
		}
		if lowest == self.order[node as usize] {
			let start = self.open.iter().rposition(|&open| open == node).unwrap_or_default();
			let cycle = self.open.split_off(start);
			cycle.iter().for_each(|&member| self.lowest[member as usize] = CLOSED);
			if cycle.len() > self.largest.len() {
				self.largest = cycle;
			}
		}
	}

	fn search_from(&mut self, root: u32) {
		self.enter(root);
		while let Some((node, at)) = self.path.last_mut() {
			let (node, next) = (*node, self.graph.after(*node).get(*at).copied());
			*at += 1;
			match next {
				None => self.leave(node),
				Some(next) if self.order[next as usize] == 0 => self.enter(next),
				Some(next) if self.lowest[next as usize] != CLOSED => self.lower(node, self.order[next as usize]),
				Some(_) => {}
			}
		}
	}
}

impl Hub {
	pub fn of(graph: &Graph) -> Hub {
		let nodes = graph.owners.len();
		let mut search = Search {
			graph,
			entered: 0,
			order: vec![0; nodes],
			lowest: vec![0; nodes],
			open: Vec::new(),
			path: Vec::new(),
			largest: Vec::new(),
		};
		for root in 0..nodes as u32 {
			if search.order[root as usize] == 0 {
				search.search_from(root);
			}
		}
		let (mut members, mut reached) = (Marks::new(nodes), Marks::new(nodes));
		let mut queue: Vec<u32> = search.largest.first().copied().into_iter().collect();
		search.largest.iter().for_each(|&member| _ = members.add(member));
		while let Some(node) = queue.pop() {
			if reached.add(node) {
				queue.extend(graph.after(node).iter().filter(|&&next| !reached.has(next)));
			}
		}
		Hub { members, reached }
	}
}
