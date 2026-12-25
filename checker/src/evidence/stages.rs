use std::hash::Hash;

use super::calls::Callers;
use super::candidates::{Candidate, Role};
use super::index::Index;
use super::judge::{Judgement, Known, judge};
use super::ledger::Ledger;
use super::namespaces::record_namespaces;
use super::reach::{Reach, Reached};
use super::recalled::{facts_in, write_names, write_parts};
use super::removals::record_removals;
use super::supplies::record_supplies;
use super::survey::Survey;
use super::trust::record_mentions;
use super::visits::{Inputs, Stage};
use crate::crew::Crew;
use crate::facts::{FileId, Relation, Set, relate, related, words_in, words_in_code_blocks, words_outside_inline_code};
use crate::lane::{MICROS_BEFORE_NAMES, MICROS_BEFORE_TYPES};
use crate::protocol::Settings;
use crate::recall::Facts;
use crate::threads::{parallel, threads};

pub struct Case<'a> {
	pub crew: &'a Crew,
	pub surveys: Vec<Vec<Survey>>,
	pub index: Index,
	pub ledger: Ledger,
	pub reach: Reach,
	pub asked: Vec<&'static Candidate>,
	pub settings: &'a Settings,
}

const MICROS_PER_KB_LINKED: u64 = 3;

const MICROS_PER_KB_SCREENED: u64 = 160;

pub fn reversed<A: Copy + Eq + Hash, B: Copy + Eq + Hash>(relation: &Relation<A, B>) -> Relation<B, A> {
	let mut result = Relation::default();
	for (&from, targets) in relation {
		for &to in targets {
			relate(&mut result, to, from);
		}
	}
	result
}

impl Case<'_> {
	pub fn judge(&self, known: Known) -> Vec<Judgement> {
		judge(&self.asked, &self.index, &self.ledger, &self.crew.world, known, self.settings)
	}

	pub(super) fn open_candidates(&self, known: Known) -> Vec<&'static Candidate> {
		self.judge(known).into_iter().map(|judgement| judgement.candidate).collect()
	}

	pub(super) fn files_reached_by<'b>(&self, candidates: impl Iterator<Item = &'b Candidate>) -> Reached {
		let mut keys = candidates.map(|candidate| candidate.key).peekable();
		if keys.peek().is_none() { self.reach.nothing() } else { self.reach.files_affected_by(keys) }
	}

	pub(super) fn absorb(&mut self, found: Vec<Ledger>) {
		for part in found {
			self.ledger.absorb(part);
		}
	}

	fn record_names_outside_projects(&mut self) {
		let files = self.crew.world.files;
		let is_loaded = |file| self.crew.members.iter().any(|member| member.loaded.contains(&file));
		let is_page = |file| files.name(file).ends_with(".mdx");
		let is_prose = |file| files.name(file).ends_with(".md");
		let outside: Vec<FileId> = files
			.ids()
			.filter(|&file| {
				files.is_source(file) && (!files.is_test(file) || is_page(file) || is_prose(file)) && !is_loaded(file)
			})
			.collect();
		let words = parallel(&outside, threads(), |&file| {
			let text = files.text(file);
			if is_prose(file) {
				words_in_code_blocks(text).collect()
			} else if is_page(file) {
				words_outside_inline_code(text).collect()
			} else {
				words_in(text).collect::<Set<_>>()
			}
		});
		self.ledger.names_used_outside.extend(words.into_iter().flatten());
	}

	pub fn link(&mut self) {
		let (crew, index) = (self.crew, &self.index);
		let found = self.visit(
			(MICROS_BEFORE_NAMES, MICROS_PER_KB_LINKED),
			|_, _| true,
			Inputs {
				stage: Stage::Link,
				facts: &|_| Facts::default(),
				write: &|to, member, survey| {
					let loaded = &crew.members[member].loaded;
					let is_reexported =
						|name: &str| related(&index.reexported, &name).any(|file| loaded.contains(file));
					write_names(
						to,
						survey,
						[
							&|name| index.type_names.contains(name),
							&|name| index.typed_values.contains(name),
							&|name| index.namespace_names.contains(name),
							&is_reexported,
						],
					);
				},
				still_holds: &|_| true,
			},
			|lane, member, survey, ledger| {
				record_mentions(lane, survey, index, crew.world.files, ledger);
				record_namespaces(lane, survey, index, &crew.members[member].loaded, ledger);
			},
		);
		self.absorb(found);
	}

	pub fn supplies_for(&self, index: &Index, files: &Reached) -> Vec<Ledger> {
		let callers = Callers::of(index, self.crew);
		let others = index.candidates.iter().filter(|candidate| !candidate.is_parameter());
		let names: Set<&'static str> = others.map(|candidate| candidate.name).collect();
		let may_supply =
			|survey: &Survey| files.has(survey.id) && !(survey.literals.is_empty() && survey.changes.is_empty());
		self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_SCREENED),
			|member, survey| {
				let is_asked = !index.holds_sources || index.asks_tests == survey.is_test;
				is_asked && (callers.may_be_in(member, survey) || may_supply(survey))
			},
			Inputs {
				stage: Stage::Supplies,
				facts: &|marks| facts_in(index, marks),
				write: &|to, member, survey| {
					to.number(u64::from(index.holds_sources));
					callers.write_names(to, member, survey);
					to.number(u64::from(may_supply(survey)));
					if may_supply(survey) {
						write_parts(to, survey, files);
					}
				},
				still_holds: &|_| true,
			},
			|lane, member, survey, ledger| {
				callers.record(lane, member, survey, ledger);
				if may_supply(survey) {
					let parts = files.parts_of(survey);
					record_supplies(lane, survey, index, &names, &parts, ledger);
					record_removals(lane, survey, index, &names, &parts, ledger);
				}
			},
		)
	}

	pub fn screen(&mut self) {
		self.record_names_outside_projects();
		let candidates = self.open_candidates(Known::Names);
		let receivers = candidates.iter().filter_map(|candidate| match candidate.role {
			Role::Parameter { receiver, .. } => Some(receiver),
			_ => None,
		});
		let index = self.index.narrow(&candidates, &receivers.collect());
		let files = self.files_reached_by(candidates.iter().copied().filter(|candidate| !candidate.is_parameter()));
		let found = self.supplies_for(&index, &files);
		self.absorb(found);
	}
}
