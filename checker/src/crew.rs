use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Instant;

use tsrs_ast::SourceFile;
use tsrs_core::P;

use crate::facts::{FileId, Set};
use crate::lane::Lane;
use crate::loading::Project;
use crate::recall::{Recall, Store};
use crate::threads::{Block, Item, Lanes, Pace, Place, spread};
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
	pub pace: Pace,
	pub recall: Option<Recall>,
}

pub fn claim(projects: &[Project]) -> Vec<Vec<P<SourceFile>>> {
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
			let mut own: Vec<_> = project.own.iter().filter(is_claimed).copied().collect();
			own.sort_by_key(|file| file.get().file_name());
			own
		})
		.collect()
}

impl Crew {
	pub fn new(world: World, members: Vec<(Project, Vec<P<SourceFile>>)>, memory: usize, store: Option<Store>) -> Crew {
		let files = world.files;
		let programs: Vec<_> = members.iter().map(|(project, _)| project.program).collect();
		let members = members.into_iter().map(|(project, claimed)| Member {
			loaded: project.own.iter().map(|&file| files.id(file)).collect(),
			claimed,
			project,
		});
		let members: Vec<Member> = members.collect();
		let homes: Vec<AtomicU32> = files.ids().map(|_| AtomicU32::new(NONE)).collect();
		Crew {
			pace: Pace::new(homes.len(), members.len()),
			recall: store.and_then(|store| Recall::new(store, files, programs.clone())),
			members,
			memory,
			lanes: Lanes::new(memory, move |member| Lane::new(programs[member], files)),
			homes,
			world,
		}
	}

	fn home_of(&self, file: FileId) -> Option<u32> {
		Some(self.homes[file.index()].load(Ordering::Relaxed)).filter(|&home| home != NONE)
	}

	pub fn with_lane<R>(&self, member: usize, file: FileId, work: impl FnOnce(&mut Lane) -> R) -> R {
		self.lanes.with(member, self.home_of(file), |_, lane| lane.run(work))
	}

	pub fn new_lanes<'a, L>(&self, make: impl Fn(usize) -> L + Send + Sync + 'a) -> Lanes<'a, L> {
		self.lanes.make_room();
		Lanes::new(self.memory, make)
	}

	pub fn longest_visit(&self, member: usize, file: FileId) -> u64 {
		self.pace.longest_visit(member, file.index())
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
		(micros_to_warm_up, micros): (u64, impl Fn(&T) -> u64 + Sync),
		work: impl Fn(&mut Lane, usize, &T, &mut O) + Sync,
	) -> Vec<O> {
		let blocks = items
			.iter()
			.enumerate()
			.flat_map(|(member, own)| self.blocks_of(member, own.iter().map(|item| (file_of(item), micros(item)))));
		let visit = |place: &Place, lane: &mut Lane, output: &mut O, _: &dyn Fn(Vec<Block>)| {
			let start = Instant::now();
			let item = &items[place.queue][place.at];
			lane.run(|lane| work(lane, place.queue, item, output));
			lane.forget_nodes();
			let file = file_of(item).index();
			self.homes[file].store(place.lane, Ordering::Relaxed);
			self.pace.record(place.queue, place.lane, file, micros(item), start.elapsed().as_micros() as u64);
		};
		let measured = |member| self.pace.micros_to_warm_up_so_far(member).unwrap_or_default().max(micros_to_warm_up);
		let measured: Vec<u64> = (0..items.len()).map(measured).collect();
		let micros_before_work =
			|member: usize, is_new_lane| if is_new_lane { measured[member] } else { micros_to_warm_up };
		spread(blocks.collect(), &self.lanes, micros_before_work, visit, |_, _| {})
	}
}
