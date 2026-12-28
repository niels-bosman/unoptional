use tsrs_ast::Kind;

use super::doubts::spots_of;
use super::ledger::Ledger;
use super::names::Name;
use super::recalled::facts_about;
use super::stages::{Case, reversed};
use super::unchecked::{MICROS_PER_KB_TRUSTED, Unchecked};
use super::visits::{Inputs, Stage};
use crate::facts::{FileId, Key, Set, follow_all};
use crate::lane::MICROS_BEFORE_TYPES;
use crate::syntax::*;

impl Case<'_> {
	fn names_of(&self, types: &Set<Key>) -> Vec<(FileId, Name)> {
		let surveys = self.surveys.iter().flatten();
		let own =
			surveys.flat_map(|survey| types.iter().filter(|key| key.file == survey.id).map(move |key| (survey, key)));
		let written = own.filter_map(|(survey, key)| node_at(survey.file, *key)).filter(|&node| is_type_owner(node));
		let spots = written.flat_map(|node| {
			let around = std::iter::once(node).chain(ancestors(node).filter(move |_| is(node, Kind::TypeLiteral)));
			spots_of(self.crew.world.files.id(file_of(node)), around)
		});
		spots.collect()
	}

	pub(super) fn follow_poured(&self, owners: &Set<Key>, types: &Set<Key>, found: &mut Ledger, in_tests: bool) {
		let is_owner = |filled: &Set<Key>| filled.iter().any(|key| owners.contains(key));
		let poured = found.types_poured.iter().filter(|(given, filled)| !types.contains(*given) && is_owner(filled));
		let poured: Set<Key> = poured.map(|(given, _)| *given).collect();
		let names = self.names_of(&poured);
		if names.is_empty() {
			return;
		}
		let types = follow_all(poured, &reversed(&self.ledger.mentions_by_type));
		let reached = self.reach.files_naming(names.into_iter());
		let unchecked = Unchecked {
			types: &types,
			reached: &reached,
			generics: &self.index.generics,
			files: self.crew.world.files,
			in_tests,
		};
		let parts = self.visit(
			(MICROS_BEFORE_TYPES, MICROS_PER_KB_TRUSTED),
			|_, survey| unchecked.may_fill(survey),
			Inputs {
				stage: Stage::Poured,
				facts: &|marks| facts_about(&types, marks),
				write: &|to, _, survey| unchecked.write(to, survey),
				still_holds: &|_| true,
			},
			|lane, _, survey, ledger| unchecked.record(lane, survey, ledger),
		);
		found.absorb(Ledger::joining(parts));
	}
}
