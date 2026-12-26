use std::fs::Metadata;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use super::earlier;

const COARSEST_CLOCK: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub struct Stamp(pub [u64; 4]);

fn nanos(time: Option<SystemTime>) -> u64 {
	time.and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map_or(u64::MAX, |since| since.as_nanos() as u64)
}

#[cfg(unix)]
fn changed_and_inode(found: &Metadata) -> [u64; 2] {
	use std::os::unix::fs::MetadataExt;
	[(found.ctime() as u64).wrapping_mul(1_000_000_000).wrapping_add(found.ctime_nsec() as u64), found.ino()]
}

#[cfg(not(unix))]
fn changed_and_inode(found: &Metadata) -> [u64; 2] {
	[nanos(found.created().ok()), 0]
}

impl Stamp {
	pub fn of(path: &str) -> Option<Stamp> {
		if earlier().is_some_and(|earlier| earlier.kind_of(path).is_some()) {
			return None;
		}
		let found = std::fs::metadata(path).ok()?;
		let [changed, inode] = changed_and_inode(&found);
		Some(Stamp([found.len(), nanos(found.modified().ok()), changed, inode]))
	}

	pub fn is_older_than(self, start: SystemTime) -> bool {
		let last_sure = nanos(start.checked_sub(COARSEST_CLOCK));
		self.0[1] < last_sure && self.0[2] < last_sure
	}
}
