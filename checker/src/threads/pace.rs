use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};

use rustc_hash::FxHashMap;

const LEAST_MICROS_TO_WARM_UP: u64 = 40_000;

struct Slowest {
	overrun: u64,
	file: usize,
}

#[derive(Default)]
struct Team {
	slowest_by_lane: Mutex<FxHashMap<u32, Slowest>>,
	warm_up: OnceLock<(u64, Vec<usize>)>,
}

pub struct Pace {
	longest: Vec<AtomicU32>,
	teams: Vec<Team>,
}

impl Pace {
	pub fn new(files: usize, teams: usize) -> Pace {
		let longest = (0..files).map(|_| AtomicU32::new(0)).collect();
		Pace { longest, teams: (0..teams).map(|_| Team::default()).collect() }
	}

	pub fn record(&self, team: usize, lane: u32, file: usize, planned: u64, spent: u64) {
		self.longest[file].fetch_max(spent as u32, Ordering::Relaxed);
		let overrun = spent.saturating_sub(planned);
		if overrun > LEAST_MICROS_TO_WARM_UP {
			let mut slowest = self.teams[team].slowest_by_lane.lock().unwrap();
			let known = slowest.entry(lane).or_insert(Slowest { overrun, file });
			if known.overrun < overrun {
				*known = Slowest { overrun, file };
			}
		}
	}

	pub fn micros_to_warm_up_so_far(&self, team: usize) -> Option<u64> {
		let slowest = self.teams[team].slowest_by_lane.lock().unwrap();
		let mut overruns: Vec<u64> = slowest.values().map(|slowest| slowest.overrun).collect();
		overruns.sort_unstable();
		overruns.get(overruns.len() / 2).copied()
	}

	fn learned(&self, team: usize) -> &(u64, Vec<usize>) {
		self.teams[team].warm_up.get_or_init(|| {
			let typical = self.micros_to_warm_up_so_far(team).unwrap_or(LEAST_MICROS_TO_WARM_UP);
			let slowest = self.teams[team].slowest_by_lane.lock().unwrap();
			(typical, slowest.values().map(|slowest| slowest.file).collect())
		})
	}

	pub fn micros_to_warm_up(&self, team: usize) -> u64 {
		self.learned(team).0
	}

	pub fn longest_visit(&self, team: usize, file: usize) -> u64 {
		let longest = u64::from(self.longest[file].load(Ordering::Relaxed));
		let (warm_up, files) = self.learned(team);
		if files.contains(&file) { longest.saturating_sub(*warm_up) } else { longest }
	}
}
