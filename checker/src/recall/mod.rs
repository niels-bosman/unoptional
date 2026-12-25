mod bytes;
mod facts;
mod groups;
mod layout;
mod marks;
mod mentions;
mod net;
mod page;
mod shape;
mod sight;
mod store;
mod table;

use std::sync::OnceLock;

use tsrs_compiler::Program;

pub use bytes::{Reader, Writer};
pub use facts::Facts;
pub use marks::{Kept, Marks};
use page::{Page, Pages};
use sight::Sight;
pub use sight::{Place, Prints};
pub use store::Store;

use crate::facts::FileId;
use crate::threads::{parallel, threads};
use crate::workspace::Files;

pub struct Recall {
	pub marks: Marks,
	pub store: Store,
	files: &'static Files,
	pages: OnceLock<Pages>,
	programs: Vec<&'static Program>,
	sights: Vec<OnceLock<Sight>>,
}

impl Recall {
	pub fn new(store: Store, files: &'static Files, programs: Vec<&'static Program>) -> Option<Recall> {
		let sights = programs.iter().map(|_| OnceLock::new()).collect();
		Some(Recall { marks: Marks::new(files)?, store, files, pages: OnceLock::new(), programs, sights })
	}

	fn read_pages(&self) -> Pages {
		let loaded: Vec<_> = self.files.loaded().collect();
		let chunks: Vec<_> = loaded.chunks(64).collect();
		let pages =
			parallel(&chunks, threads(), |chunk| chunk.iter().map(|&file| (file, Page::of(file))).collect::<Vec<_>>());
		pages.into_iter().flatten().collect()
	}

	fn sight(&self, member: usize) -> &Sight {
		let pages = self.pages.get_or_init(|| self.read_pages());
		self.sights[member].get_or_init(|| Sight::of(self.programs[member], self.files, pages))
	}

	pub fn look(&self) {
		let members: Vec<usize> = (0..self.programs.len()).collect();
		parallel(&members, threads(), |&member| {
			self.sight(member);
		});
	}

	pub fn prints(&self, member: usize, facts: &Facts) -> Prints<'_> {
		self.sight(member).prints(facts, None)
	}

	pub fn prints_of(&self, files: &[FileId], member: usize, facts: &Facts) -> Prints<'_> {
		self.sight(member).prints(facts, Some(files))
	}
}
