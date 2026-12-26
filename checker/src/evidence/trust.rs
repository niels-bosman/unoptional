use tsrs_ast::{Kind, is_type_node};

use super::containers::untyped_calls_in;
use super::index::Index;
use super::ledger::Ledger;
use super::places::{Place, place_of};
use super::reach::Parts;
use super::supply::spread_in;
use super::survey::Survey;
use super::unread_lines::{is_silenced, is_unverifiable, silenced_lines};
use crate::facts::{Key, Set, components_shown_in_comments, relate, words_in};
use crate::lane::{Definition, Lane};
use crate::syntax::*;
use crate::workspace::Files;

fn record_place(key: Key, mention: N, survey: &Survey, index: &Index, ledger: &mut Ledger) {
	let place = place_of(mention, survey, &index.type_names);
	if matches!(place, Place::Unchecked) || is_ambient(mention) {
		ledger.distrusted_types.insert(key);
	} else if let Place::Argument(receiver) = place {
		relate(&mut ledger.receivers_by_arriving_type, key, receiver);
	}
}

fn record_mention(name: N, definition: &Definition, survey: &Survey, index: &Index, ledger: &mut Ledger) {
	let Some(parent) = name.parent() else { return };
	let is_own_name = definition.node.name() == Some(name);
	let is_exported_here = definition.key.file == survey.id && has_modifier(definition.node, Kind::ExportKeyword);
	if is(parent, Kind::ExportSpecifier) || (is_own_name && is_exported_here) {
		relate(&mut ledger.names_by_exported_type, definition.key, name.text());
	} else if !is_own_name
		&& !matches!(parent.kind(), Kind::ImportSpecifier | Kind::ImportClause)
		&& !names_only_keys(name)
	{
		for owner in type_owners(name) {
			relate(&mut ledger.mentions_by_type, survey.key(owner), definition.key);
		}
		record_place(definition.key, name, survey, index, ledger);
	}
}

fn can_name_a_type(name: N, index: &Index) -> bool {
	let Some(access) = access_of(name) else { return true };
	index.typed_values.contains(name.text())
		|| access.parent().is_some_and(|parent| is(parent, Kind::ExpressionWithTypeArguments))
}

fn takes_the_type(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::TypeReference | Kind::IndexedAccessType | Kind::TypeOperator | Kind::ParenthesizedType | Kind::ArrayType
	)
}

fn names_only_keys(name: N) -> bool {
	ancestors(name)
		.take_while(|&node| takes_the_type(node) || is(node, Kind::TypeQuery))
		.any(|node| is(node, Kind::TypeOperator) && node.as_type_operator_node().operator == Kind::KeyOfKeyword)
}

fn types_reached_by(lane: &mut Lane, query: N) -> Vec<Key> {
	let around: Vec<N> =
		std::iter::once(query).chain(ancestors(query).take_while(|&node| takes_the_type(node))).collect();
	let mut named_beside: Set<Key> = Set::default();
	for (&inner, &outer) in around.iter().zip(&around[1..]) {
		for part in children(outer).into_iter().filter(|&part| part != inner && is_type_node(part)) {
			named_beside.extend(lane.types_named_at(part));
		}
	}
	let outermost = around[around.len() - 1];
	lane.types_named_at(outermost).iter().copied().filter(|key| !named_beside.contains(key)).collect()
}

fn record_type_queries(lane: &mut Lane, survey: &Survey, index: &Index, ledger: &mut Ledger) {
	let is_written_by_hand = |query: N| {
		is_handwritten(query, survey.file)
			&& !names_only_keys(query)
			&& !contains(query, &|node| is_made_by_mapper(text_of(Some(node))))
	};
	for &query in survey.type_queries.iter().filter(|&&query| is_written_by_hand(query)) {
		for key in types_reached_by(lane, query) {
			for owner in type_owners(query) {
				relate(&mut ledger.mentions_by_type, survey.key(owner), key);
			}
			record_place(key, query, survey, index, ledger);
		}
	}
}

fn names_of_members(survey: &Survey) -> impl Iterator<Item = &'static str> {
	let is_described = |&&name: &&N| {
		name.parent().is_some_and(|parent| {
			matches!(parent.kind(), Kind::MethodSignature | Kind::PropertySignature) && parent.name() == Some(name)
		})
	};
	let described = survey.names.iter().filter(move |(_, names)| names.iter().any(|name| is_described(&name)));
	described.map(|(text, _)| *text)
}

pub fn record_mentions(lane: &mut Lane, survey: &Survey, index: &Index, files: &Files, ledger: &mut Ledger) {
	if is_unverifiable(survey, files) {
		ledger.names_used_outside.extend(words_in(files.text(survey.id)));
	}
	ledger.names_used_outside.extend(components_shown_in_comments(files.text(survey.id)));
	ledger.members_named_aside.extend(&survey.reflected);
	ledger.unset_names.extend(&survey.unset);
	if survey.is_test {
		ledger.members_named_aside.extend(names_of_members(survey));
		return;
	}
	let names = survey.names.iter().filter(|(text, _)| index.type_names.contains(*text));
	for &name in names
		.flat_map(|(_, names)| names)
		.filter(|&&name| can_name_a_type(name, index) && is_handwritten(name, survey.file))
	{
		for definition in lane.definitions_at(name).iter().filter(|definition| is_type_declaration(definition.node)) {
			record_mention(name, definition, survey, index, ledger);
		}
	}
	record_type_queries(lane, survey, index, ledger);
	for &literal in survey.type_literals.iter().filter(|&&node| is_handwritten(node, survey.file)) {
		record_place(survey.key(literal), literal, survey, index, ledger);
	}
}

fn is_empty_collection(value: N) -> bool {
	is(value, Kind::NewExpression)
		&& value.arguments().is_empty()
		&& matches!(callee_name(callee_of(value)), "Array" | "Map" | "Set" | "WeakMap" | "WeakSet")
}

pub fn record_unchecked_flows(
	lane: &mut Lane,
	survey: &Survey,
	files: &Files,
	suspects: &Set<Key>,
	parts: &Parts,
	ledger: &mut Ledger,
) {
	let literals = || survey.literals.iter().filter(|&&literal| parts.has(literal, survey));
	let lines = silenced_lines(files.text(survey.id));
	if !lines.is_empty() {
		for &literal in literals().filter(|&&literal| is_silenced(literal, survey, &lines)) {
			ledger.distrusted_types.extend(lane.types_expected_at(literal, suspects));
		}
	}
	for &value in survey.flows.iter().filter(|&&value| parts.has(value, survey) && !is_empty_collection(value)) {
		ledger.distrusted_types.extend(lane.types_filled_unchecked(value, value, suspects));
		if !is_any_layer_handwritten(value, survey.file) {
			continue;
		}
		ledger.distrusted_types.extend(lane.types_given_unchecked(value, value));
		for (given, filled) in lane.types_poured(value, suspects) {
			relate(&mut ledger.types_poured, given, filled);
		}
		ledger.distrusted_types.extend(lane.types_let_go(value));
		ledger.distrusted_types.extend(lane.types_spread_unchecked(value));
		ledger.distrusted_types.extend(lane.types_forgotten(value, suspects));
		ledger.distrusted_types.extend(lane.types_changed_by_callee(value));
		for call in untyped_calls_in(value) {
			ledger.distrusted_types.extend(lane.types_invented_by(call, value, suspects));
		}
	}
	for &(target, value) in survey.overwrites.iter().filter(|(_, value)| parts.has(*value, survey)) {
		ledger.distrusted_types.extend(lane.types_overwritten_unchecked(target, value));
	}
	for &(class, base) in survey.bases.iter().filter(|(class, _)| parts.has(*class, survey)) {
		ledger.distrusted_types.extend(lane.types_inherited_unchecked(class, base));
		ledger.distrusted_types.extend(lane.types_made_up_by(base));
	}
	for &literal in literals() {
		ledger.distrusted_types.extend(lane.types_forgotten(literal, suspects));
		ledger.distrusted_types.extend(lane.types_of_methods(literal));
		for spread in literal.properties().iter().filter_map(|&property| spread_in(property)) {
			if is_any_layer_handwritten(spread, survey.file) {
				ledger.distrusted_types.extend(lane.types_filled_unchecked(spread, literal, suspects));
				ledger.distrusted_types.extend(lane.types_given_unchecked(spread, literal));
				for call in untyped_calls_in(spread) {
					ledger.distrusted_types.extend(lane.types_invented_by(call, literal, suspects));
				}
			}
		}
	}
}
