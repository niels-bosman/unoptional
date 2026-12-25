use super::groups::Groups;
use super::net::Net;

#[derive(Default)]
struct Lists {
	ends: Vec<u32>,
	items: Vec<u32>,
}

pub struct Shape {
	pub of: Vec<u32>,
	files: Lists,
	needs: Lists,
}

impl Lists {
	fn push(&mut self, items: &[u32]) {
		self.items.extend(items);
		self.ends.push(self.items.len() as u32);
	}

	fn at(&self, at: usize) -> &[u32] {
		let start = at.checked_sub(1).map_or(0, |before| self.ends[before]);
		&self.items[start as usize..self.ends[at] as usize]
	}
}

fn sort(items: &mut Vec<u32>) {
	items.sort_unstable();
	items.dedup();
}

impl Shape {
	fn place_of(&mut self, count: u32, files: &[u32], needs: &[u32]) -> u32 {
		match (files, needs) {
			([only], []) => *only,
			(_, &[only])
				if only >= count && files.iter().all(|file| self.files.at((only - count) as usize).contains(file)) =>
			{
				only
			}
			_ => {
				self.files.push(files);
				self.needs.push(needs);
				count + self.files.ends.len() as u32 - 1
			}
		}
	}

	pub fn new(net: &Net, count: u32) -> Shape {
		let groups = Groups::new(&net.edges);
		let mut shape = Shape { of: Vec::new(), files: Lists::default(), needs: Lists::default() };
		let mut places: Vec<u32> = Vec::with_capacity(groups.ends.len());
		let (mut files, mut needs) = (Vec::new(), Vec::new());
		for nodes in groups.all() {
			files.clear();
			needs.clear();
			for &node in nodes {
				files.push(net.owners[node as usize]);
				needs.extend(
					net.edges.of(node).iter().filter_map(|&next| places.get(groups.of[next as usize] as usize)),
				);
			}
			sort(&mut files);
			needs.retain(|need| files.binary_search(need).is_err());
			sort(&mut needs);
			places.push(shape.place_of(count, &files, &needs));
		}
		shape.of = groups.of.iter().map(|&group| places[group as usize]).collect();
		shape
	}

	fn needed_from(&self, starts: &[u32], count: u32) -> Vec<bool> {
		let mut is_needed = vec![false; self.files.ends.len()];
		let mark = |is_needed: &mut Vec<bool>, places: &[u32]| {
			for place in places.iter().filter_map(|place| place.checked_sub(count)) {
				is_needed[place as usize] = true;
			}
		};
		mark(&mut is_needed, starts);
		for at in (0..is_needed.len()).rev() {
			if is_needed[at] {
				mark(&mut is_needed, self.needs.at(at));
			}
		}
		is_needed
	}

	pub fn prints(&self, own: Vec<u128>, starts: Option<&[u32]>, mixed: impl Fn(u128) -> u128) -> Vec<u128> {
		let is_needed = starts.map(|starts| self.needed_from(starts, own.len() as u32));
		let mut prints = own;
		for at in 0..self.files.ends.len() {
			let is_needed = is_needed.as_ref().is_none_or(|is_needed| is_needed[at]);
			let parts = self.files.at(at).iter().chain(self.needs.at(at)).filter(|_| is_needed);
			let sum = parts.fold(0_u128, |sum, &part| sum.wrapping_add(prints[part as usize]));
			prints.push(mixed(sum));
		}
		prints
	}
}
