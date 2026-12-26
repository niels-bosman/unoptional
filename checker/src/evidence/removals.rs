use tsrs_ast::Kind;

use super::doubts::record_sources;
use super::index::Index;
use super::ledger::Ledger;
use super::reach::Parts;
use super::supply::spread_in;
use super::survey::Survey;
use crate::facts::{Key, Set};
use crate::lane::{Definition, Lane, Proof, Search, arrives_unnamed};
use crate::syntax::*;

fn is_assignment(node: N) -> bool {
	if !is(node, Kind::BinaryExpression) {
		return false;
	}
	let binary = node.as_binary_expression();
	is(binary.operator_token, Kind::EqualsToken) && holder_and_name(binary.left).is_some_and(|(_, name)| name.is_some())
}

pub fn is_change(node: N) -> bool {
	is(node, Kind::DeleteExpression)
		|| is_assignment(node)
		|| (is_call(node)
			&& is_property_access(callee_of(node))
			&& matches!(callee_name(callee_of(node)), "assign" | "deleteProperty"))
}

pub fn is_claim(node: N) -> bool {
	let fills_in = |call: N| matches!(call.arguments(), [only] if is(*only, Kind::ObjectLiteralExpression));
	is(node, Kind::AsExpression) || (is_call(node) && fills_in(node))
}

fn written_name(key: N) -> Option<&'static str> {
	matches!(key.kind(), Kind::StringLiteral | Kind::NoSubstitutionTemplateLiteral).then(|| key.text())
}

fn holder_and_name(target: N) -> Option<(N, Option<&'static str>)> {
	let access = layers_of(target).last()?;
	let name = match access.kind() {
		Kind::PropertyAccessExpression => Some(name_of(access)),
		Kind::ElementAccessExpression => written_name(access.as_element_access_expression().argument_expression),
		_ => return None,
	};
	Some((callee_of(access), name))
}

pub fn unset_at(node: N) -> Option<&'static str> {
	let is_undefined = |value: N| is(value, Kind::Identifier) && value.text() == "undefined";
	match node.kind() {
		Kind::PropertyAssignment => node.initializer().filter(|&value| is_undefined(value)).map(|_| name_of(node)),
		Kind::JsxAttribute => {
			let written = node.as_jsx_attribute().initializer.filter(|&written| is(written, Kind::JsxExpression))?;
			written.expression().filter(|&value| is_undefined(value)).map(|_| name_of(node))
		}
		Kind::DeleteExpression => holder_and_name(node.expression()?)?.1,
		Kind::BinaryExpression if is_assignment(node) => {
			let binary = node.as_binary_expression();
			is_undefined(binary.right.get()).then(|| holder_and_name(binary.left)?.1).flatten()
		}
		_ => None,
	}
}

struct Change<'a> {
	survey: &'a Survey,
	index: &'a Index,
	names: &'a Set<&'static str>,
}

impl Change<'_> {
	fn omit(
		&self,
		definitions: &[Definition],
		place: N,
		ledger: &mut Ledger,
		mut is_emptied: impl FnMut(Proof) -> bool,
	) {
		let start = || original_start(place, self.survey.file).unwrap_or(u32::MAX);
		for candidate in self.index.candidates.among(definitions).filter(|candidate| is_emptied(candidate.proof)) {
			ledger.omit(candidate, self.survey.is_test, Key::site(self.survey.id, start()));
		}
	}

	fn merged(&self, lane: &mut Lane, merge: N, ledger: &mut Ledger) {
		let parts = merge.arguments();
		for &holder in parts {
			for (name, definitions) in lane.properties_at(holder, self.names) {
				self.omit(definitions, merge, ledger, |proof| {
					let mut changing = parts.iter().skip(1);
					match proof {
						_ if proof.is_inside() => false,
						_ if proof.against_null => changing.any(|&part| lane.may_hold_null(part, name)),
						_ => changing.any(|&part| lane.may_hold(part, name) && !lane.surely_holds(part, name)),
					}
				});
			}
		}
	}

	fn missing(&self, lane: &mut Lane, cast: N, ledger: &mut Ledger) {
		let value = if is_call(cast) { cast.arguments().first().copied() } else { layers_of(cast).last() };
		let Some(value) = value.filter(|_| !is_call(cast) || lane.is_invented(cast)) else { return };
		for (name, definitions) in lane.properties_at(cast, self.names) {
			self.omit(definitions, cast, ledger, |proof| match proof {
				_ if proof.is_inside() => false,
				_ if proof.against_null => lane.may_hold_null(value, name),
				_ => !lane.surely_holds(value, name),
			});
		}
	}

	fn unnamed(&self, lane: &mut Lane, literal: N, ledger: &mut Ledger) {
		let properties = literal.properties();
		for (at, &property) in properties.iter().enumerate().filter(|&(_, &property)| arrives_unnamed(property)) {
			let proofs = [Proof::OF_TYPES, Proof::AGAINST_NULL].map(|proof| lane.may_empty(property, proof));
			if proofs == [false, false] {
				continue;
			}
			let mut held = lane.expected_properties(literal, self.names);
			for holder in properties[..at].iter().filter_map(|&before| spread_in(before)) {
				held.extend(lane.properties_at(holder, self.names));
			}
			for (name, definitions) in held {
				let is_set_later = properties[at + 1..].iter().any(|&later| name_of(later) == name);
				if !is_set_later && lane.may_be_named(property, name) {
					self.omit(definitions, property, ledger, |proof| {
						!proof.is_inside() && proofs[usize::from(proof.against_null)]
					});
				}
			}
		}
	}

	fn removed(&self, lane: &mut Lane, change: N, ledger: &mut Ledger) {
		let (target, given) = match change.kind() {
			Kind::DeleteExpression => (change.expression().and_then(holder_and_name), None),
			Kind::BinaryExpression => {
				let binary = change.as_binary_expression();
				(holder_and_name(binary.left), Some(binary.right.get()))
			}
			_ => {
				let given = change.arguments().split_first();
				let name = |rest: &[N]| rest.first().and_then(|&key| written_name(key));
				(given.map(|(&holder, rest)| (holder, name(rest))), None)
			}
		};
		let Some((holder, removed)) = target else { return };
		let held = lane.properties_at(holder, self.names).into_iter();
		for (_, definitions) in held.filter(|(name, _)| removed.is_none_or(|removed| removed == *name)) {
			if let Some(value) = given.filter(|_| !self.survey.is_test) {
				for candidate in self.index.candidates.among(definitions) {
					record_sources(&lane.declarations_behind(value, candidate.proof), candidate.key, ledger);
				}
			}
			self.omit(definitions, change, ledger, |proof| match given {
				Some(value) if proof != Proof::OF_VALUES => lane.is_possibly_absent(value, proof),
				Some(value) => lane.is_possibly_absent(value, Proof::OF_TYPES),
				None => !proof.against_null && !proof.is_inside(),
			});
		}
	}
}

pub fn record_removals(
	lane: &mut Lane,
	survey: &Survey,
	index: &Index,
	names: &Set<&'static str>,
	parts: &Parts,
	ledger: &mut Ledger,
) {
	let all = Change { survey, index, names };
	let is_read = |literal: &&N| is(**literal, Kind::ObjectLiteralExpression) && parts.has(**literal, survey);
	for &literal in survey.literals.iter().filter(is_read) {
		if !index.may_be_offered_at(lane, literal, Search::Removals) {
			continue;
		}
		lane.note_offers_at(survey.place_of(literal), literal, Search::Removals);
		all.unnamed(lane, literal, ledger);
	}
	for &change in survey.changes.iter().filter(|&&change| parts.has(change, survey)) {
		if !index.may_be_offered_at(lane, change, Search::Removals) {
			continue;
		}
		lane.note_offers_at(survey.place_of(change), change, Search::Removals);
		if is_call(change) && callee_name(callee_of(change)) == "assign" {
			let merged = change.arguments();
			all.merged(lane, change, ledger);
			for &value in merged.iter().skip(1) {
				ledger.distrusted_types.extend(lane.types_merged_unchecked(merged[0], value));
			}
		} else if is_change(change) {
			all.removed(lane, change, ledger);
		} else {
			all.missing(lane, change, ledger);
		}
	}
}
