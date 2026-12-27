use rustc_hash::FxHashMap;

use super::candidates::Candidate;
use crate::facts::{Key, Relation, Set, follow_all, merge, relate, related};
use crate::lane::Definition;

#[derive(Default)]
pub struct Ledger {
	pub receivers_by_arriving_type: Relation<Key, Key>,
	pub uses_by_receiver: Relation<Key, Key>,
	pub suppliers_by_candidate: Relation<Key, Key>,
	pub markup_suppliers_by_candidate: Relation<Key, Key>,
	pub mentions_by_type: Relation<Key, Key>,
	pub types_poured: Relation<Key, Key>,
	pub names_by_exported_type: Relation<Key, &'static str>,
	pub reexports_by_file: Relation<Key, Key>,
	pub fed_by_source: Relation<Key, Key>,
	pub fed_by_package: Relation<&'static str, Key>,
	pub sources: FxHashMap<Key, Definition>,
	pub holders_by_parameter: Relation<Key, Key>,
	pub offers: Relation<Key, Key>,
	pub omitted_candidates: Set<Key>,
	pub omitted_by_tests: Relation<Key, Key>,
	pub expected_missing: Set<Key>,
	pub types_from: Relation<Key, &'static str>,
	pub exported_receivers: Set<Key>,
	pub passed_around_receivers: Set<Key>,
	pub leaked_receivers: Set<Key>,
	pub handed_out_receivers: Set<Key>,
	pub distrusted_types: Set<Key>,
	pub open_modules: Set<Key>,
	pub imported_files: Set<Key>,
	pub accessed_names: Set<&'static str>,
	pub names_used_outside: Set<&'static str>,
	pub names_used_untyped: Set<&'static str>,
	pub names_near_unresolved_imports: Set<&'static str>,
	pub members_named_aside: Set<&'static str>,
	pub unset_names: Set<&'static str>,
	pub names_offered: Set<&'static str>,
	pub names_withheld: Set<&'static str>,
}

pub fn types_doubted(starts: &Set<Key>, mentions: &Relation<Key, Key>, poured: &Relation<Key, Key>) -> Set<Key> {
	let mut doubted = follow_all(starts.iter().copied(), mentions);
	loop {
		let filled: Vec<Key> = doubted.iter().flat_map(|key| related(poured, key)).copied().collect();
		if filled.iter().all(|key| doubted.contains(key)) {
			return doubted;
		}
		doubted = follow_all(doubted.iter().copied().chain(filled), mentions);
	}
}

impl Ledger {
	pub fn may_be_named_outside(&self, name: &str) -> bool {
		self.names_used_outside.contains(name) || self.names_near_unresolved_imports.contains(name)
	}

	pub fn is_omitted(&self, candidate: &Candidate, may_tests_omit: bool) -> bool {
		self.omitted_candidates.contains(&candidate.key)
			|| (!may_tests_omit && self.omitted_by_tests.contains_key(&candidate.key))
	}

	pub fn omit(&mut self, candidate: &Candidate, is_test: bool, site: Key) {
		if is_test {
			relate(&mut self.omitted_by_tests, candidate.key, site);
		} else {
			self.omitted_candidates.insert(candidate.key);
		}
	}

	pub fn joining(parts: Vec<Ledger>) -> Ledger {
		let mut joined = Ledger::default();
		for part in parts {
			joined.absorb(part);
		}
		joined
	}

	pub fn absorb(&mut self, other: Ledger) {
		merge(&mut self.receivers_by_arriving_type, other.receivers_by_arriving_type);
		merge(&mut self.uses_by_receiver, other.uses_by_receiver);
		merge(&mut self.suppliers_by_candidate, other.suppliers_by_candidate);
		merge(&mut self.markup_suppliers_by_candidate, other.markup_suppliers_by_candidate);
		merge(&mut self.mentions_by_type, other.mentions_by_type);
		merge(&mut self.types_poured, other.types_poured);
		merge(&mut self.names_by_exported_type, other.names_by_exported_type);
		merge(&mut self.reexports_by_file, other.reexports_by_file);
		merge(&mut self.fed_by_source, other.fed_by_source);
		merge(&mut self.fed_by_package, other.fed_by_package);
		self.sources.extend(other.sources);
		merge(&mut self.holders_by_parameter, other.holders_by_parameter);
		merge(&mut self.offers, other.offers);
		self.omitted_candidates.extend(other.omitted_candidates);
		merge(&mut self.omitted_by_tests, other.omitted_by_tests);
		self.expected_missing.extend(other.expected_missing);
		merge(&mut self.types_from, other.types_from);
		self.exported_receivers.extend(other.exported_receivers);
		self.passed_around_receivers.extend(other.passed_around_receivers);
		self.leaked_receivers.extend(other.leaked_receivers);
		self.handed_out_receivers.extend(other.handed_out_receivers);
		self.distrusted_types.extend(other.distrusted_types);
		self.open_modules.extend(other.open_modules);
		self.imported_files.extend(other.imported_files);
		self.accessed_names.extend(other.accessed_names);
		self.names_used_outside.extend(other.names_used_outside);
		self.names_used_untyped.extend(other.names_used_untyped);
		self.names_near_unresolved_imports.extend(other.names_near_unresolved_imports);
		self.members_named_aside.extend(other.members_named_aside);
		self.unset_names.extend(other.unset_names);
	}
}
