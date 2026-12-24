use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Instant;

use tsrs_ast::SourceFile;
use tsrs_core::P;

use crate::facts::{FileId, Set};
use crate::lane::Lane;
use crate::loading::Project;
use crate::threads::{Block, Item, Lanes, Place, checkers_that_fit, spread, threads};
use crate::workspace::World;

const NONE: u32 = u32::MAX;

pub struct Member {
	pub project: Project,
	pub loaded: Set<FileId>,
	pub claimed: Vec<P<SourceFile>>,
}

pub struct Crew {
	pub world: World,
	pub members: Vec<Member>,
	memory: usize,
	lanes: Lanes<'static, Lane>,
	homes: Vec<AtomicU32>,
	longest: Vec<AtomicU32>,
}

fn claim(projects: &[Project]) -> Vec<Vec<P<SourceFile>>> {
	let mut taken: Set<&str> = Set::default();
	let listed: Vec<Set<&str>> = projects
		.iter()
		.map(|project| project.listed.iter().map(String::as_str).filter(|file| taken.insert(file)).collect())
		.collect();
	projects
		.iter()
		.zip(listed)
		.map(|(project, listed)| {
			let is_claimed = |file: &&P<SourceFile>| {
				let name = file.get().file_name();
				listed.contains(name) || taken.insert(name)
			};
			project.own.iter().filter(is_claimed).copied().collect()
		})
		.collect()
}

impl Crew {
	pub fn new(world: World, projects: Vec<Project>, memory: usize) -> Crew {
		let files = world.files;
		let programs: Vec<_> = projects.iter().map(|project| project.program).collect();
		let claimed = claim(&projects);
		let members = projects.into_iter().zip(claimed).map(|(project, claimed)| Member {
			loaded: project.own.iter().map(|&file| files.id(file)).collect(),
			claimed,
			project,
		});
		let for_each_file = |value| files.ids().map(|_| AtomicU32::new(value)).collect();
		Crew {
			members: members.collect(),
			memory,
			lanes: Lanes::new(memory, move |member| Lane::new(programs[member], files)),
			homes: for_each_file(NONE),
			longest: for_each_file(0),
			world,
		}
	}

	fn home_of(&self, file: FileId) -> Option<u32> {
		Some(self.homes[file.index()].load(Ordering::Relaxed)).filter(|&home| home != NONE)
	}

	pub fn with_lane<R>(&self, member: usize, file: FileId, work: impl FnOnce(&mut Lane) -> R) -> R {
		self.lanes.with(member, self.home_of(file), |_, lane| lane.run(work))
	}

	pub fn checkers_that_fit(&self) -> usize {
		checkers_that_fit(self.memory)
	}

	pub fn new_lanes<'a>(&self, make: impl Fn(usize) -> Lane + Send + Sync + 'a) -> Lanes<'a, Lane> {
		if self.checkers_that_fit() < threads() {
			self.lanes.close_all();
		}
		Lanes::new(self.memory, make)
	}

	pub fn longest_visit(&self, file: FileId) -> u64 {
		u64::from(self.longest[file.index()].load(Ordering::Relaxed))
	}

	fn blocks_of(&self, queue: usize, items: impl Iterator<Item = (FileId, u64)>) -> Vec<Block> {
		let mut blocks: Vec<Block> = Vec::new();
		let mut lane = None;
		for (at, (file, micros)) in items.enumerate() {
			lane = self.home_of(file).or(lane);
			match blocks.iter_mut().find(|block| block.lane == lane) {
				Some(block) => block.items.push_back(Item { at, micros }),
				None => blocks.push(Block { queue, items: [Item { at, micros }].into(), lane }),
			}
		}
		blocks
	}

	pub fn visit<T: Sync, O: Default + Send>(
		&self,
		items: &[Vec<T>],
		file_of: impl Fn(&T) -> FileId + Sync,
		(micros_to_warm_up, micros): (u64, impl Fn(&T) -> u64),
		work: impl Fn(&mut Lane, usize, &T, &mut O) + Sync,
	) -> Vec<O> {
		let blocks = items
			.iter()
			.enumerate()
			.flat_map(|(member, own)| self.blocks_of(member, own.iter().map(|item| (file_of(item), micros(item)))));
		let visit = |place: &Place, lane: &mut Lane, output: &mut O| {
			let start = Instant::now();
			let item = &items[place.queue][place.at];
			lane.run(|lane| work(lane, place.queue, item, output));
			lane.forget_nodes();
			let file = file_of(item).index();
			self.homes[file].store(place.lane, Ordering::Relaxed);
			self.longest[file].fetch_max(start.elapsed().as_micros() as u32, Ordering::Relaxed);
		};
		spread(blocks.collect(), &self.lanes, micros_to_warm_up, visit, |_, _| {})
	}
}
