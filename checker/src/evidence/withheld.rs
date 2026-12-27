use std::collections::BTreeMap;

use super::candidates::{Candidate, Role};
use super::judge::{Known, is_ignored, judge};
use super::ledger::Ledger;
use super::stages::{Case, reversed};
use crate::facts::{FileId, Key, Relation, Set, follow_all, related};

pub type Withheld = BTreeMap<&'static str, Vec<FileId>>;

impl Case<'_> {
	fn packages_exposing(&self, candidate: &Candidate, mentioned_by: &Relation<Key, Key>) -> Set<&'static str> {
		let (world, ledger) = (&self.crew.world, &self.ledger);
		let is_offered = |receiver: &&Key| {
			ledger.exported_receivers.contains(receiver) || ledger.handed_out_receivers.contains(receiver)
		};
		let exposed_at: Vec<Key> = match &candidate.role {
			Role::Property { owners } => {
				let types = follow_all(owners.iter().copied(), mentioned_by);
				let taken = types.iter().flat_map(|key| related(&ledger.receivers_by_arriving_type, key));
				let exported = types.iter().filter(|key| ledger.names_by_exported_type.contains_key(key));
				exported.chain(taken.filter(is_offered)).copied().collect()
			}
			_ => vec![candidate.key],
		};
		exposed_at.iter().filter_map(|key| world.workspace.published_package_of(world.files.name(key.file))).collect()
	}

	pub(super) fn withheld_beside(&self, open: &[&'static Candidate]) -> Withheld {
		let Case { asked, index, ledger, crew, settings, .. } = self;
		let open: Set<Key> = open.iter().map(|candidate| candidate.key).collect();
		let if_private = judge(asked, index, ledger, &crew.world, Known::Names, settings, true);
		let candidates = if_private.into_iter().map(|judgement| judgement.candidate);
		let is_withheld =
			|candidate: &&Candidate| !open.contains(&candidate.key) && !is_ignored(&crew.world, candidate);
		let candidates: Vec<_> = candidates.filter(is_withheld).collect();
		let mut withheld = Withheld::default();
		if candidates.is_empty() {
			return withheld;
		}
		let found = Ledger::joining(self.supplied_among(&candidates));
		let mentioned_by = reversed(&ledger.mentions_by_type);
		let is_always_supplied = |candidate: &&Candidate| {
			found.suppliers_by_candidate.contains_key(&candidate.key) && !found.is_omitted(candidate, settings.tests)
		};
		for candidate in candidates.into_iter().filter(is_always_supplied) {
			for package in self.packages_exposing(candidate, &mentioned_by) {
				withheld.entry(package).or_default().push(candidate.key.file);
			}
		}
		withheld
	}
}
