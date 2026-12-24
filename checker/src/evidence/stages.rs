use std::hash::Hash;

use super::calls::Callers;
use super::candidates::{Candidate, Role};
use super::index::Index;
use super::judge::{Judgement, Known, judge};
use super::ledger::Ledger;
use super::namespaces::record_namespaces;
use super::overview::micros_for;
use super::reach::{Reach, Reached};
use super::removals::record_removals;
use super::supplies::record_supplies;
use super::survey::Survey;
use super::trust::{record_mentions, record_unchecked_flows};
use crate::crew::Crew;
use crate::facts::{
	FileId, Relation, Set, follow_all, relate, related, words_in, words_in_code_blocks, words_outside_inline_code,
};
use crate::lane::{Lane, MICROS_BEFORE_NAMES, MICROS_BEFORE_TYPES};
use crate::threads::{parallel, threads};

pub struct Case<'a> {
	pub crew: &'a Crew,
	pub surveys: Vec<Vec<Survey>>,
	pub index: Index,
	pub ledger: Ledger,
	pub reach: Reach,
	pub asked: Vec<&'static Candidate>,
	pub schemas: bool,
}

const MICROS_PER_KB_LINKED: u64 = 3;

const MICROS_PER_KB_SCREENED: u64 = 160;

const MICROS_PER_KB_TRUSTED: u64 = 14;

fn relevant(surveys: &[Vec<Survey>], is_relevant: impl Fn(usize, &Survey) -> bool + Sync) -> Vec<Vec<&Survey>> {
	let chunks: Vec<(usize, &[Survey])> =
		surveys.iter().enumerate().flat_map(|(member, own)| own.chunks(64).map(move |chunk| (member, chunk))).collect();
	let found = parallel(&chunks, threads(), |(member, chunk)| {
		(*member, chunk.iter().filter(|survey| is_relevant(*member, survey)).collect::<Vec<_>>())
	});
	let mut chosen: Vec<Vec<&Survey>> = surveys.iter().map(|_| Vec::new()).collect();
	for (member, own) in found {
		chosen[member].extend(own);
	}
	chosen
}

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
		judge(&self.asked, &self.index, &self.ledger, &self.crew.world, known, self.schemas)
	}

	fn open_candidates(&self, known: Known) -> Vec<&'static Candidate> {
		self.judge(known).into_iter().map(|judgement| judgement.candidate).collect()
	}

	fn files_reached_by<'b>(&self, candidates: impl Iterator<Item = &'b Candidate>) -> Reached {
		let mut keys = candidates.map(|candidate| candidate.key).peekable();
		if keys.peek().is_none() { Reached::default() } else { self.reach.files_affected_by(keys) }
	}

	fn absorb(&mut self, found: Vec<Ledger>) {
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

	pub(super) fn visit(
		&self,
		(micros_to_warm_up, micros_per_kb): (u64, u64),
		is_relevant: impl Fn(usize, &Survey) -> bool + Sync,
		record: impl Fn(&mut Lane, usize, &Survey, &mut Ledger) + Sync,
	) -> Vec<Ledger> {
		let chosen = relevant(&self.surveys, is_relevant);
		self.crew.visit(
			&chosen,
			|survey| survey.id,
			(micros_to_warm_up, |survey| micros_for(survey, micros_per_kb)),
			|lane, member, survey, ledger| record(lane, member, survey, ledger),
		)
	}

	pub fn link(&mut self) {
		let (crew, index) = (self.crew, &self.index);
		let found = self.visit(
			(MICROS_BEFORE_NAMES, MICROS_PER_KB_LINKED),
			|_, _| true,
			|lane, member, survey, ledger| {
				record_mentions(lane, survey, index, crew.world.files, ledger);
				record_namespaces(lane, survey, index, &crew.members[member].loaded, ledger);
			},
		);
		self.absorb(found);
	}

	pub fn supplies_for(&self, index: &Index, files: &Reached) -> Vec<Ledger> {
		let callers = Callers::of(index, self.crew);
		let others = index.candidates.values().filter(|candidate| !candidate.is_parameter());
		let names: Set<&'static str> = others.map(|candidate| candidate.name).collect();
		let may_supply =
			|survey: &Survey| files.has(survey.id) && !(survey.literals.is_empty() && survey.changes.is_empty());
		self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_SCREENED),
			|member, survey| {
				let is_asked = !index.holds_sources || index.asks_tests == survey.is_test;
				is_asked && (callers.may_be_in(member, survey) || may_supply(survey))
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

	pub fn trust(&mut self) {
		let candidates = self.open_candidates(Known::Supplies);
		let properties: Vec<&Candidate> = candidates.into_iter().filter(|candidate| candidate.is_property()).collect();
		let owners = properties.iter().flat_map(|candidate| match &candidate.role {
			Role::Property { owners } => owners.clone(),
			_ => Vec::new(),
		});
		let types = follow_all(owners, &reversed(&self.ledger.mentions_by_type));
		let receivers =
			types.iter().flat_map(|key| related(&self.ledger.receivers_by_arriving_type, key)).copied().collect();
		let index = self.index.narrow(&[], &receivers);
		let callers = Callers::of(&index, self.crew);
		let reached = self.files_reached_by(properties.iter().copied());
		let (files, workspace) = (self.crew.world.files, &self.crew.world.workspace);
		let named_outside = &self.ledger.names_used_outside;
		let may_fill = |survey: &Survey| !survey.is_test && reached.has(survey.id);
		let found = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_TRUSTED),
			|member, survey| callers.may_be_in(member, survey) || may_fill(survey),
			|lane, member, survey, ledger| {
				callers.record(lane, member, survey, ledger);
				if may_fill(survey) {
					record_unchecked_flows(lane, survey, files, &types, &reached.parts_of(survey), ledger);
					let is_published = workspace.is_published(files.name(survey.id));
					let is_offered = |name: &str| is_published || (name != "default" && named_outside.contains(name));
					ledger.distrusted_types.extend(lane.types_taken_from_outside(survey.file, is_offered));
				}
			},
		);
		self.absorb(found);
	}
}
