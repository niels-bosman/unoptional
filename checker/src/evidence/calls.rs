use rustc_hash::FxHashMap;
use tsrs_ast::{self as ast, Kind};

use super::candidates::{Candidate, Role};
use super::doubts::record_sources;
use super::escapes::is_handed_out;
use super::index::Index;
use super::ledger::Ledger;
use super::recalled::write_names;
use super::receivers::{DeclaredReceiver, Receiver};
use super::survey::Survey;
use super::templates::{Mentions, Template, record_hidden_uses};
use super::uses::{Use, can_name_receiver, use_of};
use crate::crew::Crew;
use crate::facts::{Key, Set, relate};
use crate::lane::Lane;
use crate::recall::Writer;
use crate::syntax::*;
use crate::threads::{parallel, threads};
use crate::workspace::is_story;

type Parameters = FxHashMap<Key, Vec<&'static Candidate>>;

pub struct Callers<'a> {
	index: &'a Index,
	parameters: Parameters,
	names_by_member: Vec<Set<&'static str>>,
}

struct Recorder<'a> {
	lane: &'a mut Lane,
	survey: &'a Survey,
	parameters: &'a Parameters,
	ledger: &'a mut Ledger,
	values: Vec<(Receiver, N)>,
}

fn is_rendered(hook: N) -> bool {
	hook.parent().is_some_and(|call| is_call(call) && callee_name(callee_of(call)).starts_with("renderHook"))
}

impl Recorder<'_> {
	fn call(&mut self, receiver: &Receiver, call: N, start: u32) {
		let site = Key::site(self.survey.id, start);
		let is_recursive = ancestors(call).any(|parent| self.survey.key(parent) == receiver.key);
		let is_evidence = !self.survey.is_test && !is_recursive;
		if is_evidence {
			relate(&mut self.ledger.uses_by_receiver, receiver.key, site);
		}
		let passed = call.arguments();
		let spread = passed.iter().position(|&argument| is(argument, Kind::SpreadElement)).unwrap_or(usize::MAX);
		for &candidate in self.parameters.get(&receiver.key).into_iter().flatten() {
			let Role::Parameter { index, .. } = candidate.role else { continue };
			let value = passed.get(index).filter(|_| index < spread);
			if value.is_none_or(|&value| self.lane.is_possibly_absent(value, candidate.proof)) {
				let own = value.filter(|_| !self.survey.is_test);
				let copied = own.map_or(&[][..], |&value| self.lane.definitions_copied(value));
				if !copied.iter().any(|definition| definition.key == candidate.key) {
					self.ledger.omitted_candidates.insert(candidate.key);
				}
			} else if is_evidence {
				relate(&mut self.ledger.suppliers_by_candidate, candidate.key, site);
				let sources = value.map_or(Vec::new(), |&value| self.lane.declarations_behind(value));
				record_sources(&sources, candidate.key, self.ledger);
			}
		}
	}

	fn value(&mut self, receiver: Receiver, node: N) {
		let crashes_the_compiler = node.parent().is_some_and(|parent| is(parent, Kind::Decorator));
		self.ledger.passed_around_receivers.insert(receiver.key);
		if is_handed_out(node) {
			self.ledger.handed_out_receivers.insert(receiver.key);
		}
		if receiver.is_component || crashes_the_compiler {
			self.ledger.leaked_receivers.insert(receiver.key);
		}
		if !crashes_the_compiler {
			self.values.push((receiver, node));
		}
	}

	fn found(&mut self, receiver: Receiver, found: Use, start: u32) {
		match found {
			Use::Export => {
				self.ledger.exported_receivers.insert(receiver.key);
			}
			Use::ExportedWrapper => {
				self.ledger.handed_out_receivers.insert(receiver.key);
			}
			Use::Call(call) => self.call(&receiver, call, start),
			Use::Markup if !self.survey.is_test => {
				relate(&mut self.ledger.uses_by_receiver, receiver.key, Key::site(self.survey.id, start));
				if receiver.key != Key::component(receiver.key.file) {
					self.ledger.passed_around_receivers.insert(receiver.key);
				}
			}
			Use::Value(node) if is_story(self.survey.file.get().file_name()) || is_rendered(node) => {
				self.ledger.passed_around_receivers.insert(receiver.key);
				self.ledger.leaked_receivers.insert(receiver.key);
			}
			Use::Value(node) if self.survey.is_test || (receiver.is_component && is_selector(node)) => {}
			Use::Value(node) => self.value(receiver, node),
			_ => {}
		}
	}

	fn callbacks(&mut self, index: &Index) {
		for (node, declared) in &self.survey.callbacks {
			let receiver = &declared.receiver;
			if self.survey.is_test
				|| !index.receivers.contains_key(&receiver.key)
				|| !is_handwritten(*node, self.survey.file)
			{
				continue;
			}
			if receiver.name.is_empty() {
				relate(&mut self.ledger.uses_by_receiver, receiver.key, self.survey.key(*node));
			}
			if ast::is_expression(*node) {
				self.values.push((receiver.clone(), *node));
			}
		}
	}

	fn expectations(&mut self) {
		for (receiver, node) in std::mem::take(&mut self.values) {
			let is_unchecked = self.lane.is_called_unchecked(node);
			if is_unchecked.is_none() && !is_handed_out(node) {
				continue;
			}
			relate(&mut self.ledger.uses_by_receiver, receiver.key, self.survey.key(node));
			if is_unchecked == Some(true) {
				self.ledger.leaked_receivers.insert(receiver.key);
			}
		}
	}
}

impl<'a> Callers<'a> {
	pub fn of(index: &'a Index, crew: &Crew) -> Callers<'a> {
		let mut parameters = Parameters::default();
		for &candidate in index.candidates.values() {
			if let Role::Parameter { receiver, .. } = candidate.role {
				parameters.entry(receiver).or_default().push(candidate);
			}
		}
		let names_by_member = parallel(&crew.members, threads(), |member| index.names_among(&member.loaded));
		Callers { index, parameters, names_by_member }
	}

	pub fn may_be_in(&self, member: usize, survey: &Survey) -> bool {
		let is_asked =
			|(_, declared): &(N, DeclaredReceiver)| self.index.receivers.contains_key(&declared.receiver.key);
		let names = &self.names_by_member[member];
		survey.callbacks.iter().any(is_asked) || survey.names.keys().any(|name| names.contains(name))
	}

	pub fn write_names(&self, to: &mut Writer, member: usize, survey: &Survey) {
		let (index, names) = (self.index, &self.names_by_member[member]);
		let is_member = |name: &str| index.member_names.contains(name);
		let is_namespace = |name: &str| index.namespace_names.contains(name);
		write_names(to, survey, [&|name| names.contains(name), &is_member, &is_namespace]);
	}

	pub fn record(&self, lane: &mut Lane, member: usize, survey: &Survey, ledger: &mut Ledger) {
		let index = self.index;
		let receiver_names = &self.names_by_member[member];
		let template = Template::of(survey.file);
		let mut mentions = Mentions::default();
		let mut recorder = Recorder { lane, survey, parameters: &self.parameters, ledger, values: Vec::new() };
		for (_, names) in survey.names.iter().filter(|(text, _)| receiver_names.contains(*text)) {
			for &name in names.iter().filter(|&&name| can_name_receiver(name, index)) {
				let Some(start) = original_start(name, survey.file) else { continue };
				let found = use_of(name, start, &template);
				if matches!(found, Use::Mention) && !template.exists() {
					continue;
				}
				let receivers = index.receivers_of(recorder.lane.definitions_at(name));
				if template.exists() {
					for receiver in receivers.iter().filter(|receiver| !receiver.is_component) {
						let (starts, spelled) = mentions.entry(receiver.key).or_default();
						starts.insert(start);
						spelled.insert(name.text());
					}
				}
				for receiver in receivers {
					if template.is_in_other_file {
						recorder.ledger.passed_around_receivers.insert(receiver.key);
						recorder.ledger.leaked_receivers.insert(receiver.key);
					}
					recorder.found(receiver, found, start);
				}
			}
		}
		recorder.callbacks(index);
		recorder.expectations();
		record_hidden_uses(mentions, &template, recorder.ledger);
	}
}
