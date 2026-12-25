use rustc_hash::FxHashMap;
use tsrs_ast::{NodeFlags, SourceFile};
use tsrs_core::P;

use super::index::Index;
use super::ledger::Ledger;
use super::links::links_in;
use super::modules::record_modules;
use super::namespaces::Globals;
use super::outline::{FileOutline, Outline};
use super::survey::Survey;
use crate::crew::Crew;
use crate::facts::{FileId, Set};
use crate::lane::MICROS_BEFORE_NAMES;
use crate::threads::{both, parallel, threads};
use crate::workspace::Files;

struct Described {
	survey: Survey,
	outline: Outline,
}

#[derive(Default)]
pub struct Overview {
	pub index: Index,
	pub ledger: Ledger,
	pub outlines: Vec<(FileId, FileOutline)>,
}

const MICROS_PER_KB_OUTLINED: u64 = 6;

pub fn micros_for(survey: &Survey, micros_per_kb: u64) -> u64 {
	survey.file.get().text().len() as u64 * micros_per_kb / 1000
}

fn describe_all(crew: &Crew, files: &[Vec<P<SourceFile>>], are_declarations: bool) -> Vec<Vec<Described>> {
	let known = crew.world.files;
	let chunks: Vec<(usize, &[P<SourceFile>])> =
		files.iter().enumerate().flat_map(|(member, own)| own.chunks(32).map(move |chunk| (member, chunk))).collect();
	let described = parallel(&chunks, threads(), |(member, chunk)| {
		let describe = |&file: &P<SourceFile>| {
			let is_test = are_declarations || known.is_test(known.id(file));
			let survey = Survey::of(file, known, is_test);
			let outline = Outline::of(file, &survey.candidate_nodes);
			Described { survey, outline }
		};
		(*member, chunk.iter().map(describe).collect::<Vec<_>>())
	});
	let mut result: Vec<Vec<Described>> = files.iter().map(|_| Vec::new()).collect();
	for (member, own) in described {
		result[member].extend(own);
	}
	result
}

fn unclaimed_declarations(crew: &Crew) -> Vec<Vec<P<SourceFile>>> {
	let mut taken = Set::default();
	let members = crew.members.iter();
	members
		.map(|member| {
			let declarations = member.project.declarations.iter().copied();
			declarations.filter(|&file| taken.insert(crew.world.files.id(file))).collect()
		})
		.collect()
}

fn globals_by_member(crew: &Crew, described: &[Vec<Described>], declarations: &[Vec<Described>]) -> Vec<Globals> {
	let declared: FxHashMap<FileId, &Outline> =
		declarations.iter().flatten().map(|described| (described.survey.id, &described.outline)).collect();
	let members: Vec<_> = crew.members.iter().zip(described).collect();
	parallel(&members, threads(), |(member, own)| {
		let files = member.project.declarations.iter().map(|&file| crew.world.files.id(file));
		let outlines = files.filter_map(|file| declared.get(&file).copied());
		let outlines = outlines.chain(own.iter().map(|described| &described.outline));
		Globals::new(outlines.flat_map(|outline| outline.globals.iter().copied()).collect())
	})
}

fn open_namespaces(files: &Files, described: &mut [&mut Described]) {
	let mut closed: FxHashMap<&'static str, bool> = FxHashMap::default();
	for (&name, names) in described.iter().flat_map(|described| &described.outline.namespaces) {
		let is_first = !closed.contains_key(name);
		closed.insert(name, is_first && name != "JSX" && !names.contains("JSX"));
	}
	closed.retain(|_, is_closed| *is_closed);
	let own: Set<FileId> = described.iter().map(|described| described.survey.id).collect();
	let outside: Vec<FileId> = files.loaded_ids().filter(|file| !own.contains(file)).collect();
	for name in closed.keys().copied().collect::<Vec<_>>() {
		if parallel(&outside, threads(), |&file| files.text(file).contains(name)).contains(&true) {
			closed.remove(name);
		}
	}
	for described in described {
		described.outline.open_up(|name| !closed.contains_key(name));
	}
}

fn can_hide_errors(survey: &Survey) -> bool {
	let file = survey.file.get();
	!file.comment_directives.get().is_empty()
		|| file.span_map().is_some()
		|| file.as_node().flags().intersects(NodeFlags::JavaScriptFile)
}

fn open_private_members(described: &mut [&mut Described]) {
	let private: Set<&'static str> =
		described.iter().flat_map(|described| described.outline.private.iter().map(|(_, member)| *member)).collect();
	let surveys: Vec<&Survey> = described.iter().map(|described| &described.survey).collect();
	let chunks: Vec<&[&Survey]> = surveys.chunks(64).collect();
	let found = parallel(&chunks, threads(), |chunk| {
		let hidden = chunk.iter().filter(|survey| can_hide_errors(survey)).flat_map(|survey| survey.names.keys());
		let named = chunk.iter().flat_map(|survey| &survey.texts).chain(hidden).copied();
		named.filter(|name| private.contains(name)).collect::<Vec<_>>()
	});
	let open: Set<&'static str> = found.into_iter().flatten().collect();
	for described in described {
		described.outline.open_private(|name| open.contains(name));
	}
}

pub fn overview(crew: &Crew) -> (Vec<Vec<Survey>>, Overview) {
	let claimed: Vec<_> = crew.members.iter().map(|member| member.claimed.clone()).collect();
	let mut described = describe_all(crew, &claimed, false);
	let mut declarations = describe_all(crew, &unclaimed_declarations(crew), true);
	let mut all: Vec<_> = described.iter_mut().chain(&mut declarations).flatten().collect();
	open_namespaces(crew.world.files, &mut all);
	open_private_members(&mut all);
	let globals = globals_by_member(crew, &described, &declarations);
	let items: Vec<Vec<(&Described, bool)>> = described
		.iter()
		.zip(&declarations)
		.map(|(own, declared)| {
			let declared = declared.iter().map(|described| (described, true));
			declared.chain(own.iter().map(|described| (described, false))).collect()
		})
		.collect();
	let found = crew.visit(
		&items,
		|(described, _)| described.survey.id,
		(MICROS_BEFORE_NAMES, |(described, _)| micros_for(&described.survey, MICROS_PER_KB_OUTLINED)),
		|lane, member, &(Described { survey, outline }, is_declaration), found: &mut Overview| {
			let globals = &globals[member];
			found.outlines.push((
				survey.id,
				FileOutline {
					imports: crew.imports_of(lane, survey, outline),
					names: outline.names.iter().copied().collect(),
					dependents: outline.dependents(&globals.names),
					globals: outline.globals.clone(),
					exported: outline.exported.clone(),
					used_globals: globals.used_in(survey),
				},
			));
			if !is_declaration {
				record_modules(&crew.world, lane, survey, &mut found.ledger);
				found.index.add(survey, crew.world.files, &mut found.ledger);
				found.index.typed_values.extend(outline.globals.iter().chain(outline.namespaces.values().flatten()));
				found.index.links.extend(links_in(lane, survey));
			}
		},
	);
	let mut whole = Overview::default();
	let (mut indexes, mut ledgers) = (Vec::new(), Vec::new());
	for part in found {
		indexes.push(part.index);
		ledgers.push(part.ledger);
		whole.outlines.extend(part.outlines);
	}
	both(
		|| indexes.into_iter().for_each(|index| whole.index.absorb(index)),
		|| ledgers.into_iter().for_each(|ledger| whole.ledger.absorb(ledger)),
	);
	let surveys = described.into_iter().map(|own| own.into_iter().map(|described| described.survey).collect());
	(surveys.collect(), whole)
}
