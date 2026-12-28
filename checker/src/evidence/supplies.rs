use tsrs_ast::Kind;

use super::candidates::Candidate;
use super::filled::record_filled;
use super::index::Index;
use super::ledger::Ledger;
use super::outside::record_origins;
use super::reach::Parts;
use super::supply::{Given, Supply};
use super::survey::Survey;
use crate::facts::{Key, Set, relate};
use crate::lane::{Lane, Proof, Search};
use crate::syntax::*;

fn is_part_of_spread(lane: &mut Lane, node: N) -> bool {
	let Some(parent) = node.parent() else { return false };
	match parent.kind() {
		Kind::SpreadAssignment | Kind::JsxSpreadAttribute => true,
		Kind::BinaryExpression if lane.is_needless_spare(node, parent) => false,
		Kind::ParenthesizedExpression | Kind::BinaryExpression | Kind::ConditionalExpression => {
			is_part_of_spread(lane, parent)
		}
		_ => false,
	}
}

pub(super) fn callee_around(literal: N) -> &'static str {
	literal.parent().filter(|&parent| is_call_or_new(parent)).map_or("", |call| callee_name(callee_of(call)))
}

fn is_markup(literal: N) -> bool {
	is(literal, Kind::JsxAttributes) || is_made_by_mapper(callee_around(literal))
}

fn is_plain_element(literal: N) -> bool {
	let Some(parent) = literal.parent() else { return false };
	if is(literal, Kind::JsxAttributes) {
		let tag = text_of(Some(parent.tag_name()));
		return tag.starts_with(|c: char| c.is_ascii_lowercase())
			&& tag.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit());
	}
	let element = Some(parent).filter(|&call| is_call(call)).map(callee_of).filter(|&callee| is_call(callee));
	element.is_some_and(|call| {
		call.arguments()
			.iter()
			.any(|&argument| is_property_access(argument) && callee_name(callee_of(argument)) == "__VLS_intrinsics")
	})
}

fn is_supplier(lane: &mut Lane, literal: N, survey: &Survey) -> bool {
	!is_plain_element(literal)
		&& callee_around(literal) != "withDefaults"
		&& (is_handwritten(literal, survey.file) || is_markup(literal))
		&& !is_part_of_spread(lane, literal)
}

pub(super) fn is_own_default(literal: N) -> bool {
	literal.parent().is_some_and(|parent| {
		matches!(parent.kind(), Kind::Parameter | Kind::BindingElement) && parent.initializer() == Some(literal)
	})
}

fn record_supply(
	lane: &mut Lane,
	survey: &Survey,
	literal: N,
	(supply, wanted, proof): (&Supply, &[&Candidate], Proof),
	ledger: &mut Ledger,
) {
	let site_of = |place: N| Key::site(survey.id, original_start(place, survey.file).unwrap_or(u32::MAX));
	match supply.given(lane, proof) {
		Given::Value if survey.is_test || is_own_default(literal) => {}
		Given::Value => {
			let site = site_of(supply.value().unwrap_or(literal));
			let origins = supply.origins(lane, proof);
			let changed = supply.changed(lane);
			for candidate in wanted {
				record_origins(&origins, candidate.key, ledger);
				if changed.contains(&candidate.declaration) {
					continue;
				}
				relate(&mut ledger.suppliers_by_candidate, candidate.key, site);
				if is_markup(literal) {
					relate(&mut ledger.markup_suppliers_by_candidate, candidate.key, site);
				}
			}
		}
		Given::Empty => {
			let copied = if survey.is_test { &[] } else { supply.copied(lane) };
			let is_own_copy =
				|candidate: &&&Candidate| copied.iter().any(|definition| definition.key == candidate.declaration);
			for candidate in wanted.iter().filter(|candidate| !is_own_copy(candidate)) {
				ledger.omit(candidate, survey.is_test, site_of(literal));
			}
		}
		Given::Nothing => {}
	}
}

pub fn record_supplies(
	lane: &mut Lane,
	survey: &Survey,
	index: &Index,
	names: &Set<&'static str>,
	parts: &Parts,
	ledger: &mut Ledger,
) {
	record_filled(lane, survey, index, parts, ledger);
	for &literal in survey.literals.iter().filter(|&&literal| parts.has(literal, survey)) {
		if !index.may_be_offered_at(lane, literal, Search::Supplies) {
			continue;
		}
		lane.note_offers_at(survey.place_of(literal), literal, Search::Supplies);
		if !is_supplier(lane, literal, survey) {
			continue;
		}
		if let Some(context) = lane.context_filled_by(literal) {
			lane.note_context(context);
			for wanted in index.candidates.among(&[context]) {
				let supply = Supply::of(literal, "value");
				record_supply(lane, survey, literal, (&supply, &[wanted], wanted.proof), ledger);
			}
		}
		for (name, definitions) in lane.expected_properties(literal, names) {
			let supply = Supply::of(literal, name);
			let own = supply.property().map(|property| survey.key(property));
			let wanted = index.candidates.among(definitions).filter(|candidate| Some(candidate.declaration) != own);
			let (mut others, apart): (Vec<_>, Vec<_>) =
				wanted.partition(|candidate| matches!(candidate.proof, Proof::OF_TYPES | Proof::OF_VALUES));
			let is_emptied =
				|lane: &mut Lane| supply.value().is_some_and(|value| !lane.is_present_at(value, Proof::OF_TYPES));
			if index.holds_sources && !others.is_empty() && !lane.is_required_at(literal, name) && !is_emptied(lane) {
				others.clear();
			}
			let is_loose = others.iter().all(|candidate| candidate.proof == Proof::OF_TYPES);
			let proof = if is_loose { Proof::OF_TYPES } else { Proof::OF_VALUES };
			if !others.is_empty() {
				record_supply(lane, survey, literal, (&supply, &others, proof), ledger);
			}
			for wanted in apart {
				record_supply(lane, survey, literal, (&supply, &[wanted], wanted.proof), ledger);
			}
		}
	}
}
