use rustc_hash::FxHashMap;

use super::groups::Edges;
use super::layout::Layout;
use super::mentions::{EVERYTHING, Lead};
use super::table::{DEFAULT, Table};
use crate::threads::{parallel, threads};

pub type Targets = FxHashMap<&'static str, Vec<u32>>;

const UNKNOWN: u32 = u32::MAX;

pub struct Net {
	pub edges: Edges,
	pub owners: Vec<u32>,
	pub layout: Layout,
}

#[derive(Default)]
struct Part {
	edges: Edges,
	handed_on: Vec<(usize, u32, &'static str)>,
}

struct Plan<'a> {
	tables: &'a [&'a Table],
	targets: &'a [Targets],
	factories: &'a [&'static str],
	layout: Layout,
}

impl Plan<'_> {
	fn request(&self, file: u32, name: &'static str, part: &mut Part) {
		let table = self.tables[file as usize];
		let may_be_the_module = name == DEFAULT && !table.exported.contains_key(DEFAULT);
		let node = if name == EVERYTHING || table.shows_everything || may_be_the_module {
			self.layout.all_of(file)
		} else if let Some((at, _)) = table.exported.get(name) {
			self.layout.exported(file, table, *at)
		} else if table.stars.is_empty() {
			self.layout.content(file)
		} else {
			part.handed_on.push((part.edges.targets.len(), file, name));
			UNKNOWN
		};
		part.edges.targets.push(node);
	}

	fn load(&self, file: u32, specifier: &str, name: &'static str, part: &mut Part) {
		for &target in self.targets[file as usize].get(specifier).into_iter().flatten() {
			self.request(target, name, part);
		}
	}

	fn follow(&self, file: u32, lead: Lead, part: &mut Part) {
		let table = self.tables[file as usize];
		let (name, member) = match lead {
			Lead::Module(specifier, name) => return self.load(file, specifier, name, part),
			Lead::Statement(at) => return part.edges.targets.push(self.layout.whole(file, at)),
			Lead::Name(name) => (name, None),
			Lead::Member(name, member) => (name, Some(member)),
		};
		let declared = table.declared.get(name).into_iter().flatten();
		part.edges.targets.extend(declared.map(|&at| self.layout.shown(file, at)));
		if let Some(&Lead::Module(specifier, name)) = table.imported.get(name) {
			let taken = member.filter(|_| name == EVERYTHING);
			self.load(file, specifier, taken.unwrap_or(name), part);
		}
	}

	fn follow_stars(&self, file: u32, name: &'static str, part: &mut Part) {
		for star in &self.tables[file as usize].stars {
			self.load(file, star, name, part);
		}
		part.edges.close();
	}

	fn part_of(&self, file: u32) -> Part {
		let (table, layout) = (self.tables[file as usize], &self.layout);
		let count = table.statements.len() as u32;
		let mut part = Part::default();
		let steering = (0..).zip(&table.statements).filter(|(_, statement)| statement.steers);
		part.edges.targets.extend(steering.map(|(at, _)| layout.whole(file, at)));
		for (specifier, _) in self.targets[file as usize].iter().filter(|(name, _)| !table.specifiers.contains(*name)) {
			self.load(file, specifier, EVERYTHING, &mut part);
		}
		for &name in self.factories.iter().chain(&table.factories) {
			self.follow(file, Lead::Name(name), &mut part);
		}
		part.edges.close();
		part.edges.targets.extend((0..count).map(|at| layout.whole(file, at)));
		part.edges.close();
		part.edges.targets.push(layout.course(file));
		part.edges.targets.extend((0..table.exported.len() as u32).map(|at| layout.exported(file, table, at)));
		self.follow_stars(file, EVERYTHING, &mut part);
		part.edges.close();
		for statement in &table.statements {
			for leads in [&statement.shown, &statement.whole] {
				part.edges.targets.push(layout.course(file));
				leads.iter().for_each(|&lead| self.follow(file, lead, &mut part));
				part.edges.close();
			}
		}
		let mut exported: Vec<_> = table.exported.values().collect();
		exported.sort_unstable_by_key(|(at, _)| *at);
		for (_, leads) in exported {
			leads.iter().for_each(|&lead| self.follow(file, lead, &mut part));
			part.edges.close();
		}
		part
	}
}

impl Net {
	pub fn new(tables: &[&Table], targets: &[Targets], factories: &[&'static str]) -> Net {
		let (layout, mut owners) = Layout::of(tables);
		let plan = Plan { tables, targets, factories, layout };
		let files: Vec<u32> = (0..tables.len() as u32).collect();
		let chunks: Vec<&[u32]> = files.chunks(32).collect();
		let parts =
			parallel(&chunks, threads(), |chunk| chunk.iter().map(|&file| plan.part_of(file)).collect::<Vec<_>>());
		let mut edges = Edges::default();
		let mut known: FxHashMap<(u32, &'static str), u32> = FxHashMap::default();
		let mut waiting = Vec::new();
		let mut join = |mut part: Part, waiting: &mut Vec<(u32, &'static str)>| {
			for (at, file, name) in part.handed_on.drain(..) {
				part.edges.targets[at] = *known.entry((file, name)).or_insert_with(|| {
					waiting.push((file, name));
					owners.push(file);
					owners.len() as u32 - 1
				});
			}
			edges.append(&part.edges);
		};
		parts.into_iter().flatten().for_each(|part| join(part, &mut waiting));
		let mut at = 0;
		while let Some(&(file, name)) = waiting.get(at) {
			let mut part = Part::default();
			plan.follow_stars(file, name, &mut part);
			join(part, &mut waiting);
			at += 1;
		}
		Net { edges, owners, layout: plan.layout }
	}
}
