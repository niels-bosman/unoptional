use tsrs_ast::Kind;

use super::doubts::record_sources;
use super::index::Index;
use super::ledger::Ledger;
use super::reach::Parts;
use super::survey::Survey;
use crate::facts::Set;
use crate::lane::{Lane, Search};
use crate::syntax::*;

pub fn record_inherited(
	lane: &mut Lane,
	survey: &Survey,
	index: &Index,
	names: &Set<&'static str>,
	parts: &Parts,
	ledger: &mut Ledger,
) {
	for &(class, base) in survey.bases.iter().filter(|(class, _)| parts.has(*class, survey)) {
		if !index.may_be_offered_at(lane, base, Search::Supplies) {
			continue;
		}
		lane.note_offers_at(survey.place_of(class), base, Search::Supplies);
		let expected = lane.properties_at(base, names);
		if !index.holds_sources || survey.is_test {
			continue;
		}
		for (name, definitions) in expected {
			let own = lane.definitions_spread(class, name);
			let own = own.iter().filter(|own| definitions.iter().all(|definition| definition.key != own.key));
			for (&own, candidate) in own.flat_map(|own| index.candidates.among(definitions).map(move |one| (own, one)))
			{
				let is_field = is(own.node, Kind::PropertyDeclaration);
				let made = if is_field { own.node.initializer() } else { Some(own.node) };
				if made.is_some_and(|made| lane.is_possibly_absent(made, candidate.proof)) {
					ledger.omit(candidate, false, survey.key(own.node));
				}
				let behind = made.map_or(Vec::new(), |made| lane.declarations_behind(made, candidate.proof));
				record_sources(&behind, candidate.key, ledger);
				if is_field {
					record_sources(&[own.about(candidate.proof)], candidate.key, ledger);
				}
			}
		}
	}
}
