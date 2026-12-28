use tsrs_ast::Kind;

use super::candidates::Candidate;
use super::index::Index;
use super::ledger::Ledger;
use super::outside::record_origins;
use super::reach::Parts;
use super::supplies::{callee_around, is_own_default};
use super::supply::{Given, Supply};
use super::survey::Survey;
use crate::facts::{Key, relate};
use crate::lane::{Filled, Lane, Origins};
use crate::syntax::*;

fn written_in(origins: &Origins, name: &'static str) -> Vec<Supply> {
	let holders = origins.definitions.iter().filter_map(|definition| definition.node.parent());
	holders.filter(|&holder| is(holder, Kind::ObjectLiteralExpression)).map(|holder| Supply::of(holder, name)).collect()
}

fn given_by(lane: &mut Lane, field: &Filled, written: &[Supply], index: &Index, candidate: &Candidate) -> Given {
	let origins = lane.origins_of_filled(field);
	match lane.is_filled(field, candidate.proof) {
		_ if index.holds_sources && lane.is_left_open(field) => Given::Nothing,
		Some(true) if written.iter().any(|supply| supply.changed(lane).contains(&candidate.declaration)) => {
			Given::Nothing
		}
		Some(true) if written.iter().any(|supply| supply.given(lane, candidate.proof) == Given::Empty) => Given::Empty,
		Some(true) => Given::Value,
		Some(false) => {
			let copied = written.iter().flat_map(|supply| supply.copied(lane));
			let may_become_required =
				origins.definitions.iter().chain(copied).any(|definition| index.candidates.has(definition.key));
			if may_become_required { Given::Nothing } else { Given::Empty }
		}
		None => Given::Nothing,
	}
}

fn places_giving(value: N, written: &[Supply]) -> Vec<N> {
	let given = written.iter().filter_map(Supply::value);
	let mut places: Vec<N> = given.filter(|&given| ancestors(given).any(|around| around == value)).collect();
	if places.is_empty() || places.len() < written.len() {
		places.push(value);
	}
	places
}

fn record_field(lane: &mut Lane, survey: &Survey, field: &Filled, value: N, index: &Index, ledger: &mut Ledger) {
	let site_of = |place: N| Key::site(survey.id, original_start(place, survey.file).unwrap_or(u32::MAX));
	let origins = lane.origins_of_filled(field);
	for candidate in index.candidates.among(lane.definitions_filled(field)).filter(|one| !one.proof.is_inside()) {
		let written = written_in(&origins, candidate.name);
		match given_by(lane, field, &written, index, candidate) {
			Given::Value if !survey.is_test => {
				record_origins(&origins, candidate.key, ledger);
				for supply in &written {
					record_origins(&supply.origins(lane, candidate.proof), candidate.key, ledger);
				}
				for place in places_giving(value, &written) {
					relate(&mut ledger.suppliers_by_candidate, candidate.key, site_of(place));
				}
			}
			Given::Empty => ledger.omit(candidate, survey.is_test, site_of(value)),
			_ => {}
		}
	}
}

pub fn record_filled(lane: &mut Lane, survey: &Survey, index: &Index, parts: &Parts, ledger: &mut Ledger) {
	for &value in survey.flows.iter().filter(|&&value| parts.has(value, survey)) {
		if is_own_default(value) || callee_around(value) == "withDefaults" {
			continue;
		}
		for field in lane.fields_filled(value) {
			for &definition in lane.definitions_filled(field) {
				lane.note_field_at(survey.place_of(value), definition);
			}
			record_field(lane, survey, field, value, index, ledger);
		}
	}
}
