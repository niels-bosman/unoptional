use tsrs_ast::Kind;

use super::containers::untyped_calls_in;
use super::ledger::Ledger;
use super::reach::{Parts, Reached};
use super::recalled::{write_names, write_parts};
use super::receivers::is_class_like;
use super::supply::spread_in;
use super::survey::Survey;
use super::unread_lines::{is_silenced, silenced_lines};
use crate::facts::relate;
use crate::facts::{Key, Set};
use crate::lane::Lane;
use crate::recall::Writer;
use crate::syntax::*;
use crate::workspace::Files;

pub const MICROS_PER_KB_TRUSTED: u64 = 14;

pub fn name_of_generic(node: N) -> Option<&'static str> {
	if !is_function(node) || node.body().is_none() {
		return None;
	}
	let is_generic = std::iter::once(node)
		.chain(ancestors(node).filter(|&around| is_class_like(around)))
		.any(|owner| !owner.type_parameters().is_empty());
	let is_named = !matches!(node.kind(), Kind::ArrowFunction | Kind::FunctionExpression);
	let holder = variable_holding(node).or_else(|| outermost_layer(node).parent());
	let name = name_of(if is_named { node } else { holder? });
	(is_generic && !name.is_empty()).then_some(name)
}

fn generic_calls_in(survey: &Survey, generics: &Set<&'static str>) -> impl Iterator<Item = N> {
	let names = survey.names.iter().filter(|(name, _)| generics.contains(*name));
	names.flat_map(|(_, names)| names).filter_map(|&name| {
		let callee = access_of(name).unwrap_or(name);
		callee.parent().filter(|&call| is_call(call) && callee_of(call) == callee && call.type_arguments().is_empty())
	})
}

fn is_empty_collection(value: N) -> bool {
	is(value, Kind::NewExpression)
		&& value.arguments().is_empty()
		&& matches!(callee_name(callee_of(value)), "Array" | "Map" | "Set" | "WeakMap" | "WeakSet")
}

pub struct Unchecked<'a> {
	pub types: &'a Set<Key>,
	pub reached: &'a Reached,
	pub generics: &'a Set<&'static str>,
	pub files: &'a Files,
	pub in_tests: bool,
}

impl Unchecked<'_> {
	pub fn may_fill(&self, survey: &Survey) -> bool {
		survey.is_test == self.in_tests && self.reached.has(survey.id)
	}

	pub fn write(&self, to: &mut Writer, survey: &Survey) {
		to.number(u64::from(self.may_fill(survey)));
		if self.may_fill(survey) {
			write_parts(to, self.reached.parts_of(survey));
			write_names(to, survey, [&|name| self.generics.contains(name)]);
		}
	}

	pub fn record(&self, lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
		if self.may_fill(survey) {
			record_unchecked_flows(lane, survey, self, &self.reached.parts_of(survey), ledger);
		}
	}
}

fn record_unchecked_flows(
	lane: &mut Lane,
	survey: &Survey,
	Unchecked { types: suspects, generics, files, .. }: &Unchecked,
	parts: &Parts,
	ledger: &mut Ledger,
) {
	for call in generic_calls_in(survey, generics).filter(|&call| parts.has(call, survey)) {
		ledger.distrusted_types.extend(lane.types_handed_out_by(call));
	}
	let literals = || survey.literals.iter().filter(|&&literal| parts.has(literal, survey));
	let lines = silenced_lines(files.text(survey.id));
	if !lines.is_empty() {
		let values = literals().chain(survey.flows.iter().filter(|&&value| parts.has(value, survey)));
		for &value in values.filter(|&&value| is_silenced(value, survey, &lines)) {
			ledger.distrusted_types.extend(lane.types_expected_at(value, suspects));
		}
	}
	for &value in survey.flows.iter().filter(|&&value| parts.has(value, survey) && !is_empty_collection(value)) {
		ledger.distrusted_types.extend(lane.types_filled_unchecked(value, value, suspects));
		if !is_any_layer_handwritten(value, survey.file) {
			continue;
		}
		ledger.distrusted_types.extend(lane.types_given_unchecked(value, value));
		ledger.distrusted_types.extend(lane.types_let_go(value));
		ledger.distrusted_types.extend(lane.types_spread_unchecked(value));
		ledger.distrusted_types.extend(lane.types_forgotten(value, suspects));
		ledger.distrusted_types.extend(lane.types_changed_under_another_name(value));
		for call in untyped_calls_in(value) {
			ledger.distrusted_types.extend(lane.types_invented_by(call, value, suspects));
		}
	}
	let values = survey.flows.iter().chain(survey.callbacks.iter().map(|(callback, _)| callback));
	for &value in values.filter(|&&value| parts.has(value, survey) && is_any_layer_handwritten(value, survey.file)) {
		for (given, filled) in lane.types_poured(value, suspects) {
			relate(&mut ledger.types_poured, given, filled);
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
