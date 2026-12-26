use rustc_hash::FxHashMap;
use tsrs_ast::Kind;

use super::candidates::Candidate;
use super::doubts::record_sources;
use super::index::Index;
use super::judge::Known;
use super::ledger::Ledger;
use super::recalled::{facts_in, write_names, write_parts};
use super::stages::{Case, reversed};
use super::survey::Survey;
use super::visits::{Inputs, Stage};
use crate::facts::{FileId, Key, Relation, Set, follow_all, relate, related};
use crate::lane::{About, Lane, MICROS_BEFORE_TYPES, Origins, Proof};
use crate::syntax::*;
use crate::workspace::World;

const MICROS_PER_KB_READ: u64 = 14;

fn is_generated(name: &str, text: &str) -> bool {
	let is_named = name.split(['/', '.', '_', '-']).any(|part| matches!(part, "gen" | "generated"));
	let mut rest = text.trim_start();
	loop {
		let end = if rest.starts_with("//") {
			rest.find('\n').unwrap_or(rest.len())
		} else if rest.starts_with("/*") {
			rest.find("*/").map_or(rest.len(), |at| at + 2)
		} else {
			return is_named;
		};
		if rest[..end].to_ascii_lowercase().contains("generated") {
			return true;
		}
		rest = rest[end..].trim_start();
	}
}

fn is_taken_with_care(lane: &mut Lane, survey: &Survey, element: N, proof: Proof) -> bool {
	if element.initializer().is_some() && !proof.against_null {
		return true;
	}
	let mut reads = survey.names.get(name_of(element)).into_iter().flatten();
	reads.any(|&read| {
		lane.definitions_at(read).iter().any(|definition| definition.node == element) && lane.is_precaution(read, proof)
	})
}

fn record_reads(lane: &mut Lane, survey: &Survey, index: &Index, name: N, ledger: &mut Ledger) {
	let element = name.parent().filter(|&parent| is(parent, Kind::BindingElement));
	let element = element.filter(|element| element.property_name().or(element.name()) == Some(name));
	let definitions = match element {
		Some(element) => lane.definitions_taken(element),
		None => lane.definitions_at(name),
	};
	for candidate in index.candidates.among(definitions) {
		let is_careful = match element {
			Some(element) => is_taken_with_care(lane, survey, element, candidate.proof),
			None => lane.is_precaution(access_of(name).unwrap_or(name), candidate.proof),
		};
		if is_careful {
			ledger.expected_missing.insert(candidate.key);
		}
	}
}

pub fn record_origins(origins: &Origins, fed: Key, ledger: &mut Ledger) {
	record_sources(&origins.definitions, fed, ledger);
	for &package in &origins.packages {
		relate(&mut ledger.fed_by_package, package, fed);
	}
}

impl Case<'_> {
	fn told_from_outside(&self) -> Relation<Key, &'static str> {
		let World { files, workspace, .. } = &self.crew.world;
		let mut told = reversed(&self.ledger.fed_by_package);
		let mut generated: FxHashMap<FileId, Option<&'static str>> = FxHashMap::default();
		for source in self.ledger.sources.values().filter(|source| is(source.node, Kind::PropertySignature)) {
			let file = source.key.file;
			let known = generated.entry(file).or_insert_with(|| {
				let name = workspace.relative(files.name(file));
				is_generated(name, files.text(file)).then_some(name)
			});
			if let Some(name) = known {
				for &fed in related(&self.ledger.fed_by_source, &source.key) {
					relate(&mut told, fed, *name);
				}
			}
		}
		told
	}

	fn read_with_care(&mut self, asked: &[&'static Candidate]) {
		let index = self.index.narrow(asked, &Set::default());
		let names: Set<&'static str> = asked.iter().map(|candidate| candidate.name).collect();
		let files = self.files_reached_by(asked.iter().copied());
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_READ),
			|_, survey| !survey.is_test && files.has(survey.id) && survey.names.keys().any(|name| names.contains(name)),
			Inputs {
				stage: Stage::Read,
				facts: &|marks| facts_in(&index, marks),
				write: &|to, _, survey| {
					write_parts(to, files.parts_of(survey));
					write_names(to, survey, [&|name| names.contains(name)]);
				},
				still_holds: &|_| true,
			},
			|lane, _, survey, ledger| {
				for name in survey.names.iter().filter(|(text, _)| names.contains(*text)).flat_map(|(_, names)| names) {
					record_reads(lane, survey, &index, *name, ledger);
				}
			},
		);
		self.absorb(found);
	}

	pub fn weigh(&mut self) {
		let told = self.told_from_outside();
		let reached = follow_all(told.keys().copied(), &self.ledger.fed_by_source);
		let mut asked = self.open_candidates(Known::Everything);
		asked.retain(|candidate| reached.contains(&candidate.key));
		self.read_with_care(&asked);
		let fed_by = reversed(&self.ledger.fed_by_source);
		let is_careful = |candidate: &&&Candidate| {
			candidate.proof.about == About::Default || self.ledger.expected_missing.contains(&candidate.key)
		};
		let mut found = Relation::default();
		for candidate in asked.iter().filter(is_careful) {
			for name in follow_all([candidate.key], &fed_by).iter().flat_map(|key| related(&told, key)) {
				relate(&mut found, candidate.key, *name);
			}
		}
		self.ledger.types_from = found;
	}
}
