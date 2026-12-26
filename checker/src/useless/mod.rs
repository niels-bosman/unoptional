mod cut;
mod find;
mod given;
mod layout;
mod statements;

use tsrs_ast::SourceFile;
use tsrs_core::P;

use crate::confirm::Confirm;
use crate::crew::Crew;
use crate::evidence::{ByDeclaration, Candidate, Edit, Rewrite, Role, proven_strictly};
use crate::facts::{FileId, Key, Set};
use crate::finding::Place;
use crate::lane::{About, Lane, Proof};
use crate::protocol::Settings;
use crate::syntax::*;
use crate::threads::{parallel, threads};
use crate::workspace::is_java_script;
use cut::Scissors;
use find::{Finder, Found};
use given::{Asks, Reader, Reason};
use layout::{Layout, Span};

const FILES_AT_ONCE: usize = 16;

pub struct Useless {
	pub removals: Vec<&'static Candidate>,
	pub left: Vec<Place>,
}

struct Search<'a> {
	confirm: &'a Confirm,
	fixed: &'a [&'static Candidate],
	required: ByDeclaration,
}

impl Search<'_> {
	fn files(&self) -> Vec<(usize, Vec<P<SourceFile>>)> {
		let files = self.confirm.crew.world.files;
		let names: Set<&str> = self.required.iter().map(|candidate| candidate.name).collect();
		let mut found = Vec::new();
		for (member, own) in self.confirm.crew.members.iter().enumerate() {
			let is_asked = |file: &&P<SourceFile>| {
				let id = files.id(**file);
				files.is_source(id) && !is_java_script(files.name(id)) && self.confirm.verdict.names_any(id, &names)
			};
			let own: Vec<P<SourceFile>> = own.claimed.iter().filter(is_asked).copied().collect();
			found.extend(own.chunks(FILES_AT_ONCE).map(|chunk| (member, chunk.to_vec())));
		}
		found
	}

	fn look(&self, member: usize, files: &[P<SourceFile>]) -> Vec<(P<SourceFile>, Found)> {
		let edited = self.confirm.edited(member, self.fixed);
		let known = self.confirm.crew.world.files;
		let mut after = Lane::new(edited, known);
		let mut found = Vec::new();
		for &file in files {
			let own = self.confirm.crew.with_lane(member, known.id(file), |before| {
				let reader = Reader {
					before,
					after: &mut after,
					file,
					copy: edited.latest(file),
					required: &self.required,
					reasons: Vec::new(),
					is_direct: true,
				};
				let scissors = Scissors { file, layout: Layout(file.get().text()) };
				let mut finder = Finder { reader, scissors, found: Vec::new(), is_quiet: false };
				finder.visit(file.get().as_node());
				finder.found
			});
			found.extend(own.into_iter().map(|found| (file, found)));
		}
		found
	}

	fn removal(&self, file: P<SourceFile>, found: &Found) -> Option<Candidate> {
		let id = self.confirm.crew.world.files.id(file);
		let cut = found.cut.as_ref()?;
		let source = self.confirm.crew.world.files.text(id);
		let start = original_start(found.node, file)?;
		let edit = |&(start, end): &Span| {
			let from = original_position(file, start)?;
			let edit = Edit { start: from, end: from + end - start, draft: "" };
			let is_same =
				source.get(from as usize..edit.end as usize)? == file.get().text().get(start as usize..end as usize)?;
			is_same.then_some(edit)
		};
		let rewrite = |edit: Edit| {
			let declaration = source.get(start as usize..edit.end as usize).unwrap_or_default();
			Rewrite { edit, text: String::new(), declaration }
		};
		let is_wide = |span: &&Span| span.0 < span.1;
		let key = key_in(id, found.node);
		Some(Candidate {
			key,
			declaration: key,
			name: "",
			owner: "",
			start,
			role: Role::Check,
			proof: Proof::OF_VALUES,
			blanks: cut.blanks.iter().filter(is_wide).map(edit).collect::<Option<_>>()?,
			advice: String::new(),
			never_passed: "",
			rewrites: cut.gaps.iter().filter(is_wide).map(|span| edit(span).map(rewrite)).collect::<Option<_>>()?,
		})
	}
}

fn proven(crew: &Crew, settings: &Settings, found: &[(P<SourceFile>, Found)], against_null: bool) -> Set<Key> {
	let cuts = found.iter().filter(|(_, found)| found.cut.is_some());
	let is_asked = |(candidate, asks): &&Reason| needs(candidate, *asks)[usize::from(against_null)];
	let mut seen = Set::default();
	let reasons = cuts.flat_map(|(_, found)| &found.reasons).filter(is_asked).map(|&(candidate, _)| candidate);
	let asked: Vec<&Candidate> = reasons.filter(|candidate| seen.insert(candidate.key)).collect();
	if asked.is_empty() { Set::default() } else { proven_strictly(crew, settings, &asked, against_null) }
}

fn needs(candidate: &Candidate, asks: Asks) -> [bool; 2] {
	[asks != Asks::Null, asks != Asks::Undefined && candidate.never_passed == "null"]
}

pub fn find_useless(
	confirm: &Confirm,
	settings: &Settings,
	fixed: &[&'static Candidate],
	is_asked: &dyn Fn(FileId) -> bool,
) -> Useless {
	let crew = confirm.crew;
	let is_unset = |candidate: &&&'static Candidate| candidate.proof.about == About::Value;
	let required: ByDeclaration = fixed.iter().filter(is_unset).copied().collect();
	let search = Search { confirm, fixed, required };
	let found: Vec<(P<SourceFile>, Found)> =
		parallel(&search.files(), threads(), |(member, files)| search.look(*member, files))
			.into_iter()
			.flatten()
			.collect();
	let proven = [false, true].map(|against_null| proven(crew, settings, &found, against_null));
	let is_proven = |&(candidate, asks): &Reason| {
		let needs = needs(candidate, asks);
		(0..2).all(|at| !needs[at] || proven[at].contains(&candidate.key))
	};
	let mut removals: Vec<&'static Candidate> = Vec::new();
	for (file, found) in &found {
		if is_asked(crew.world.files.id(*file)) && found.reasons.iter().all(is_proven) {
			removals.extend(search.removal(*file, found).map(|removal| &*Box::leak(Box::new(removal))));
		}
	}
	let removals = confirm.after(fixed).accepted(&removals);
	let removed: Set<Key> = removals.iter().map(|removal| removal.key).collect();
	let is_left =
		|(file, found): &&(P<SourceFile>, Found)| !removed.contains(&key_in(crew.world.files.id(*file), found.node));
	let left = found.iter().filter(is_left);
	let left = left.filter_map(|(file, found)| Some((crew.world.files.id(*file), original_start(found.node, *file)?)));
	Useless { removals, left: left.collect() }
}
