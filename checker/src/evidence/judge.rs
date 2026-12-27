use super::candidates::{Candidate, Role};
use super::index::Index;
use super::ledger::{Ledger, types_doubted};
use super::receivers::Receiver;
use crate::facts::{Key, Set, follow_all, related};
use crate::protocol::Settings;
use crate::workspace::World;

const IGNORE: &str = "unoptional-ignore";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Known {
	Names,
	Supplies,
	Everything,
}

pub struct Judgement {
	pub candidate: &'static Candidate,
	pub callers: Vec<Key>,
	pub needed_at: Vec<Key>,
	pub is_only_markup: bool,
	pub types_from: Vec<&'static str>,
}

struct Judge<'a> {
	index: &'a Index,
	ledger: &'a Ledger,
	world: &'a World,
	known: Known,
	settings: &'a Settings,
	are_all_private: bool,
	exposed: Set<Key>,
	exposed_receivers: Set<Key>,
}

pub fn is_ignored(world: &World, candidate: &Candidate) -> bool {
	let text = world.files.text(candidate.key.file);
	let (before, after) = text.split_at(candidate.start as usize);
	let from = before.rmatch_indices('\n').nth(1).map_or(0, |(at, _)| at + 1);
	let to = after.find('\n').map_or(text.len(), |length| candidate.start as usize + length);
	text[from..to].contains(IGNORE)
}

impl Judge<'_> {
	fn is_reachable(&self, receiver: &Receiver) -> bool {
		self.is_named_outside(receiver)
			|| self.exposed_receivers.contains(&receiver.key)
			|| (self.ledger.exported_receivers.contains(&receiver.key)
				&& self.exposed.contains(&Key::file(receiver.key.file)))
			|| (self.is_published(receiver.key) && self.is_offered(receiver))
	}

	fn is_named_outside(&self, receiver: &Receiver) -> bool {
		self.ledger.may_be_named_outside(receiver.name)
			&& receiver.root.is_none_or(|root| self.ledger.names_used_outside.contains(root))
	}

	fn is_offered(&self, receiver: &Receiver) -> bool {
		self.ledger.exported_receivers.contains(&receiver.key)
			|| self.ledger.handed_out_receivers.contains(&receiver.key)
	}

	fn is_published(&self, key: Key) -> bool {
		!self.are_all_private && self.world.workspace.is_published(self.world.files.name(key.file))
	}

	fn is_unused(&self, receiver: &Receiver) -> bool {
		self.known == Known::Everything
			&& !self.ledger.uses_by_receiver.contains_key(&receiver.key)
			&& (receiver.is_traceable || receiver.is_component || !self.ledger.accessed_names.contains(receiver.name))
	}

	fn can_receive_unseen(&self, key: &Key) -> bool {
		self.index.receivers.get(key).is_none_or(|receiver| {
			self.ledger.leaked_receivers.contains(key) || self.is_reachable(receiver) || self.is_unused(receiver)
		})
	}

	fn distrusted_types(&self) -> Set<Key> {
		let ledger = self.ledger;
		let used_outside = ledger.names_by_exported_type.iter().filter(|(key, names)| {
			names.iter().any(|name| ledger.may_be_named_outside(name)) || self.is_published(**key)
		});
		let arriving_unseen = ledger
			.receivers_by_arriving_type
			.iter()
			.filter(|(_, receivers)| receivers.iter().any(|key| self.can_receive_unseen(key)));
		let unseen = used_outside.map(|(key, _)| key).chain(arriving_unseen.map(|(key, _)| key));
		let doubted = types_doubted(&ledger.distrusted_types, &ledger.mentions_by_type, &ledger.types_poured);
		follow_all(unseen.copied().chain(doubted), &ledger.mentions_by_type)
	}

	fn may_change(&self, candidate: &Candidate, distrusted: &Set<Key>) -> bool {
		match &candidate.role {
			Role::Parameter { receiver, .. } => self.index.receivers.get(receiver).is_some_and(|known| {
				known.is_traceable
					&& !self.ledger.passed_around_receivers.contains(receiver)
					&& !self.is_reachable(known)
					&& !(known.is_member && self.ledger.members_named_aside.contains(known.name))
			}),
			Role::Property { owners } => !owners.iter().any(|owner| distrusted.contains(owner)),
			Role::Schema => self.settings.schemas && !self.is_published(candidate.key),
			Role::Check => false,
		}
	}

	fn is_unnecessary(&self, candidate: &Candidate, distrusted: &Set<Key>) -> bool {
		let is_supplied = self.known == Known::Names || self.ledger.suppliers_by_candidate.contains_key(&candidate.key);
		is_supplied
			&& !self.ledger.is_omitted(candidate, self.settings.tests)
			&& self.world.files.is_source(candidate.key.file)
			&& self.may_change(candidate, distrusted)
			&& !(self.known == Known::Everything && is_ignored(self.world, candidate))
	}
}

pub fn judge(
	asked: &[&'static Candidate],
	index: &Index,
	ledger: &Ledger,
	world: &World,
	known: Known,
	settings: &Settings,
	are_all_private: bool,
) -> Vec<Judgement> {
	let exposed = follow_all(ledger.open_modules.iter().copied(), &ledger.reexports_by_file);
	let exposed_receivers = index
		.receivers_by_declaration
		.iter()
		.filter(|(declaration, _)| exposed.contains(declaration))
		.flat_map(|(_, receivers)| receivers.iter().copied())
		.collect();
	let judge = Judge { index, ledger, world, known, settings, are_all_private, exposed, exposed_receivers };
	let distrusted = judge.distrusted_types();
	asked
		.iter()
		.filter(|candidate| judge.is_unnecessary(candidate, &distrusted))
		.map(|&candidate| {
			let callers: Vec<Key> = related(&ledger.suppliers_by_candidate, &candidate.key).copied().collect();
			let in_markup = related(&ledger.markup_suppliers_by_candidate, &candidate.key).count();
			let is_only_markup = in_markup == callers.len();
			let needed_at = related(&ledger.omitted_by_tests, &candidate.key).copied().collect();
			let mut types_from: Vec<&'static str> = related(&ledger.types_from, &candidate.key).copied().collect();
			types_from.sort_unstable();
			Judgement { candidate, callers, needed_at, is_only_markup, types_from }
		})
		.collect()
}
