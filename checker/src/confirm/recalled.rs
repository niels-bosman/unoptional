use tsrs_ast::SourceFile;
use tsrs_core::P;

use super::Confirm;
use super::edited::Edited;
use super::jobs::{FileCheck, Job, Purpose};
use super::problems::{Problem, Spot};
use crate::evidence::{Candidate, Edit};
use crate::facts::FileId;
use crate::recall::{Facts, Kept, Marks, Reader, Writer};

fn keep_spot(spot: Spot, to: &mut Writer, marks: &Marks) {
	to.all(spot.file.into_iter(), |to, file: FileId| file.keep(to, marks));
	to.number(u64::from(spot.position));
}

fn recall_spot(from: &mut Reader, marks: &Marks) -> Option<Spot> {
	let file = from.all(|from| FileId::recall(from, marks))?.pop();
	Some(Spot { file, position: from.number()? as u32 })
}

impl Problem {
	fn keep(&self, to: &mut Writer, marks: &Marks) {
		let (position, code, message) = &self.identity;
		to.number(u64::from(*position));
		to.fixed(code.to_le_bytes());
		to.text(message);
		keep_spot(self.spot, to, marks);
		to.all(self.places.iter(), |to, &place| keep_spot(place, to, marks));
		to.all(self.names.iter(), |to, name| to.text(name));
		to.all(self.missing.iter(), |to, name| to.text(name));
	}

	fn recall(from: &mut Reader, marks: &Marks) -> Option<Problem> {
		let identity = (from.number()? as u32, i32::from_le_bytes(from.fixed()?), from.text()?.to_owned());
		Some(Problem {
			identity,
			spot: recall_spot(from, marks)?,
			places: from.all(|from| recall_spot(from, marks))?,
			names: from.all(|from| from.text().map(str::to_owned))?,
			missing: from.all(|from| from.text().map(str::to_owned))?,
		})
	}
}

fn facts_of(edits: impl Iterator<Item = (FileId, Edit)>) -> Facts {
	let mut facts = Facts::default();
	for (file, Edit { start, end, draft }) in edits {
		let mut fact = Writer::default();
		fact.number(u64::from(start));
		fact.number(u64::from(end));
		fact.text(draft);
		facts.add(file, &fact);
	}
	facts
}

fn describe(item: &FileCheck, purpose: &Purpose, mut print: Writer) -> u128 {
	print.text(if matches!(purpose, Purpose::Answer(..)) { "alone" } else { "checked" });
	print.number(u64::from(item.statements.is_some()));
	print.all(item.statements.as_deref().unwrap_or_default().iter(), |print, range| {
		print.number(range.start as u64);
		print.number(range.end as u64);
	});
	print.print()
}

impl Confirm {
	pub fn edited(&self, member: usize, candidates: &[&'static Candidate]) -> &'static Edited {
		let mut edits = rustc_hash::FxHashMap::<P<SourceFile>, Vec<Edit>>::default();
		for candidate in self.given.iter().chain(candidates) {
			if let Some(file) = self.file_in(member, candidate.key.file) {
				edits.entry(file).or_default().extend(&candidate.blanks);
			}
		}
		Edited::new(self.program(member), self.drafts, edits)
	}

	pub(super) fn recalled(&self, mut job: Job) -> Job {
		let Some(recall) = &self.crew.recall else { return job };
		let mut items = std::mem::take(&mut job.items);
		let files: Vec<FileId> = items.iter().map(|item| item.file).collect();
		let edits = job.edited.edits.iter();
		let edits = edits.flat_map(|(&file, own)| own.iter().map(move |&edit| (self.crew.world.files.id(file), edit)));
		let prints = recall.prints_of(&files, job.member, &facts_of(edits));
		for item in &mut items {
			item.print = prints.of(item.file).map(|print| describe(item, &job.purpose, print));
			item.known = item.print.and_then(|print| {
				recall.store.recall(print, |from| from.all(|from| Problem::recall(from, &recall.marks)))
			});
			if item.known.is_some() {
				item.micros = 0;
			}
		}
		Job { items, ..job }
	}

	pub(super) fn remember(&self, item: &FileCheck, errors: &[Problem]) {
		if let Some((recall, print)) = self.crew.recall.as_ref().zip(item.print) {
			let mut kept = Writer::default();
			kept.all(errors.iter(), |to, error| error.keep(to, &recall.marks));
			recall.store.keep(print, kept);
		}
	}
}
