use tsrs_ast::Kind;

use super::doubts::record_sources;
use super::index::Index;
use super::ledger::Ledger;
use super::reach::Parts;
use super::survey::Survey;
use crate::facts::{Key, Set, relate};
use crate::lane::{Definition, Lane, Proof, Search};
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

fn callee_around(literal: N) -> &'static str {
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

fn is_own_default(literal: N) -> bool {
	literal.parent().is_some_and(|parent| {
		matches!(parent.kind(), Kind::Parameter | Kind::BindingElement) && parent.initializer() == Some(literal)
	})
}

pub fn spread_in(property: N) -> Option<N> {
	matches!(property.kind(), Kind::SpreadAssignment | Kind::JsxSpreadAttribute)
		.then(|| property.expression())
		.flatten()
}

fn value_in(property: N) -> Option<N> {
	match property.kind() {
		Kind::PropertyAssignment => property.initializer(),
		Kind::ShorthandPropertyAssignment => property.name(),
		Kind::JsxAttribute => {
			let written = property.as_jsx_attribute().initializer?;
			is(written, Kind::JsxExpression).then(|| written.expression()).flatten()
		}
		_ => None,
	}
}

fn is_blank(child: N) -> bool {
	match child.kind() {
		Kind::JsxText => child.as_jsx_text().contains_only_trivia_white_spaces,
		Kind::JsxExpression => child.expression().is_none(),
		_ => false,
	}
}

fn children_in(literal: N) -> Vec<N> {
	let element = literal.parent().filter(|&tag| is(tag, Kind::JsxOpeningElement)).and_then(|tag| tag.parent());
	let children = element.map_or(&[][..], |element| element.as_jsx_element().children.nodes());
	children.iter().copied().filter(|&child| !is_blank(child)).collect()
}

fn are_present(lane: &mut Lane, children: &[N], proof: Proof) -> bool {
	match children {
		[only] if is(*only, Kind::JsxExpression) => {
			only.expression().is_some_and(|value| !lane.is_possibly_absent(value, proof))
		}
		_ => true,
	}
}

fn last_spread_with(lane: &mut Lane, literal: N, name: &'static str, written: Option<usize>) -> Option<N> {
	let properties = literal.properties();
	let later = written.map_or(properties, |at| &properties[at + 1..]);
	later.iter().rev().filter_map(|&property| spread_in(property)).find(|&holder| lane.may_hold(holder, name))
}

fn copied_by(lane: &mut Lane, literal: N, name: &'static str, written: Option<usize>) -> &'static [Definition] {
	if let Some(holder) = last_spread_with(lane, literal, name, written) {
		return lane.definitions_held(holder, name);
	}
	let value = written.and_then(|at| value_in(literal.properties()[at]));
	value.map_or(&[], |value| lane.definitions_copied(value))
}

fn sources_of_supply(lane: &mut Lane, literal: N, name: &'static str, written: Option<usize>) -> Vec<Definition> {
	if let Some(holder) = last_spread_with(lane, literal, name, written) {
		return lane.definitions_spread(holder, name).to_vec();
	}
	let value = written.and_then(|at| value_in(literal.properties()[at]));
	value.map_or(Vec::new(), |value| lane.declarations_behind(value))
}

fn changed_by(lane: &mut Lane, literal: N, name: &'static str) -> Vec<Key> {
	let spreads = literal.properties().iter().filter_map(|&property| spread_in(property));
	spreads.flat_map(|holder| lane.definitions_held(holder, name)).map(|definition| definition.key).collect()
}

fn is_present(lane: &mut Lane, literal: N, name: &'static str, written: Option<usize>, proof: Proof) -> bool {
	let properties = literal.properties();
	let value = written.and_then(|at| value_in(properties[at]));
	let is_held = if is(literal, Kind::JsxAttributes) {
		match last_spread_with(lane, literal, name, written) {
			Some(holder) => lane.surely_holds(holder, name),
			None => written.is_some(),
		}
	} else {
		lane.surely_holds(literal, name)
	};
	is_held && !value.is_some_and(|value| lane.is_possibly_absent(value, proof))
}

pub fn record_supplies(
	lane: &mut Lane,
	survey: &Survey,
	index: &Index,
	names: &Set<&'static str>,
	parts: &Parts,
	ledger: &mut Ledger,
) {
	for &literal in survey.literals.iter().filter(|&&literal| parts.has(literal, survey)) {
		if !index.may_be_offered_at(lane, literal, Search::Supplies) {
			continue;
		}
		lane.note_offers_at(survey.place_of(literal), literal, Search::Supplies);
		if !is_supplier(lane, literal, survey) {
			continue;
		}
		let properties = literal.properties();
		for (name, definitions) in lane.expected_properties(literal, names) {
			let written = properties.iter().rposition(|&property| name_of(property) == name);
			let own = written.map(|at| survey.key(properties[at]));
			let wanted: Vec<Key> = definitions
				.iter()
				.map(|definition| definition.key)
				.filter(|key| index.candidates.contains_key(key) && Some(*key) != own)
				.collect();
			if wanted.is_empty() || (index.holds_sources && !lane.is_required_at(literal, name)) {
				continue;
			}
			let nested = if name == "children" { children_in(literal) } else { Vec::new() };
			let is_loose = wanted.iter().all(|key| index.candidates[key].proof == Proof::OfTypes);
			let proof = if is_loose { Proof::OfTypes } else { Proof::OfValues };
			let is_supplied = if nested.is_empty() {
				is_present(lane, literal, name, written, proof)
			} else {
				are_present(lane, &nested, proof)
			};
			if !is_supplied {
				let copied = if survey.is_test { &[] } else { copied_by(lane, literal, name, written) };
				let is_own_copy = |key: &Key| copied.iter().any(|definition| definition.key == *key);
				ledger.omitted_candidates.extend(wanted.into_iter().filter(|key| !is_own_copy(key)));
				continue;
			}
			if survey.is_test || is_own_default(literal) {
				continue;
			}
			let place = written.and_then(|at| value_in(properties[at])).unwrap_or(literal);
			let site = Key::site(survey.id, original_start(place, survey.file).unwrap_or(u32::MAX));
			let sources = sources_of_supply(lane, literal, name, written);
			let changed = changed_by(lane, literal, name);
			for key in wanted {
				record_sources(&sources, key, ledger);
				if changed.contains(&key) {
					continue;
				}
				relate(&mut ledger.suppliers_by_candidate, key, site);
				if is_markup(literal) {
					relate(&mut ledger.markup_suppliers_by_candidate, key, site);
				}
			}
		}
	}
}
