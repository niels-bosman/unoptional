mod collect;
mod compare;
mod findings;
mod skipped;
mod snapshot;

use std::path::Path;

pub use collect::Notes;
use compare::{Unchanged, compare};
use snapshot::Snapshot;

use crate::disk::{print_of_all, seen};
use crate::finding::Finding;
use crate::protocol::Settings;
use crate::recall::{Reader, Store, Writer};
use crate::skipped::Skipped;
use crate::tried::Tried;
use crate::workspace::folder_of;

const FOLDER: &str = "node_modules/.cache/unoptional";

pub struct Cache {
	root: String,
	file: String,
	build: u128,
}

pub struct Known {
	pub findings: Vec<Finding>,
	pub tried: Tried,
	pub skipped: Skipped,
	snapshot: Snapshot,
}

impl Known {
	pub fn loaded(&self) -> Vec<String> {
		let folders = self.snapshot.folders.iter();
		let files = folders.flat_map(|folder| folder.files.iter().map(move |file| (folder.path, file)));
		files.filter(|(_, file)| file.is_loaded).map(|(path, file)| format!("{path}/{}", file.name)).collect()
	}
}

fn folder_for(root: &str) -> Option<String> {
	let mut above = root;
	loop {
		if Path::new(above).join("node_modules").is_dir() {
			return Some(format!("{above}/{FOLDER}"));
		}
		if above.is_empty() {
			return None;
		}
		above = folder_of(above);
	}
}

fn read_all(file: &str) -> Option<Reader> {
	Reader::unsealed(std::fs::read(file).ok()?.leak())
}

fn write_all(file: &str, content: Writer) -> Option<()> {
	let unfinished = format!("{file}.{}", std::process::id());
	std::fs::create_dir_all(folder_of(file)).ok()?;
	let is_written = std::fs::write(&unfinished, content.sealed()).and_then(|()| std::fs::rename(&unfinished, file));
	if is_written.is_err() {
		let _ = std::fs::remove_file(unfinished);
	}
	is_written.ok()
}

impl Cache {
	pub fn open(settings: &Settings, root: &str) -> Option<Cache> {
		let build = xxhash_rust::xxh3::xxh3_128(&std::fs::read(std::env::current_exe().ok()?).ok()?);
		let schemas = if settings.schemas { "schemas" } else { "" };
		let tests = if settings.tests { "tests" } else { "" };
		let name = print_of_all([root, schemas, tests].into_iter().chain(settings.configs.iter().map(String::as_str)));
		let file = format!("{}/{name:032x}", folder_for(root)?);
		Some(Cache { root: root.to_owned(), file, build })
	}

	pub fn known(&self) -> Option<Known> {
		let mut from = read_all(&self.file)?;
		if u128::from_le_bytes(from.fixed()?) != self.build {
			return None;
		}
		let findings = from.all(findings::read)?;
		let (tried, skipped) = (findings::read_tried(&mut from)?, skipped::read(&mut from)?);
		let Unchanged { snapshot, is_restamped } = compare(&Snapshot::read(&mut from)?, &self.root)?;
		if is_restamped {
			self.write(&findings, &tried, &skipped, &snapshot);
		}
		Some(Known { findings, tried, skipped, snapshot })
	}

	fn write(&self, findings: &[Finding], tried: &Tried, skipped: &Skipped, snapshot: &Snapshot) {
		let mut to = Writer::default();
		to.fixed(self.build.to_le_bytes());
		to.all(findings.iter(), findings::write);
		findings::write_tried(&mut to, tried);
		skipped::write(&mut to, skipped);
		snapshot.write(&mut to);
		write_all(&self.file, to);
	}

	fn steps(&self) -> String {
		format!("{}-steps", self.file)
	}

	pub fn store(&self) -> Store {
		let content = read_all(&self.steps()).and_then(|mut from| {
			let build = u128::from_le_bytes(from.fixed()?);
			(build == self.build).then_some(from)
		});
		Store::read(content)
	}

	pub fn save_steps(&self, store: &Store) {
		let mut to = Writer::default();
		to.fixed(self.build.to_le_bytes());
		store.write(&mut to);
		if seen().is_consistent() {
			write_all(&self.steps(), to);
		}
	}

	pub fn save(&self, findings: &[Finding], tried: &Tried, skipped: &Skipped, notes: Notes) {
		let snapshot = notes.latest();
		if seen().is_consistent() {
			self.write(findings, tried, skipped, &snapshot);
		}
	}
}
