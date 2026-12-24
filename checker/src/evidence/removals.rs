use tsrs_ast::Kind;

use super::index::Index;
use super::ledger::Ledger;
use super::reach::Parts;
use super::survey::Survey;
use crate::facts::Set;
use crate::lane::Lane;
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

fn removed_at(lane: &mut Lane, change: N) -> Option<(N, Option<&'static str>)> {
	match change.kind() {
		Kind::DeleteExpression => holder_and_name(change.expression()?),
		Kind::BinaryExpression => {
			let binary = change.as_binary_expression();
			lane.is_possibly_absent(binary.right.get()).then(|| holder_and_name(binary.left)).flatten()
		}
		_ => {
			let (&holder, rest) = change.arguments().split_first()?;
			Some((holder, rest.first().and_then(|&key| written_name(key))))
		}
	}
}

fn record_merged(lane: &mut Lane, parts: &[N], index: &Index, names: &Set<&'static str>, ledger: &mut Ledger) {
	for &holder in parts {
		for (name, definitions) in lane.properties_at(holder, names) {
			let may_take_away = |&part: &N| lane.may_hold(part, name) && !lane.surely_holds(part, name);
			if parts.iter().skip(1).any(may_take_away) {
				let keys = definitions.iter().map(|definition| definition.key);
				ledger.omitted_candidates.extend(keys.filter(|key| index.candidates.contains_key(key)));
			}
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
	for &change in survey.changes.iter().filter(|&&change| parts.has(change, survey)) {
		if is_call(change) && callee_name(callee_of(change)) == "assign" {
			let merged = change.arguments();
			record_merged(lane, merged, index, names, ledger);
			for &value in merged.iter().skip(1) {
				ledger.distrusted_types.extend(lane.types_merged_unchecked(merged[0], value));
			}
			continue;
		}
		let Some((holder, removed)) = removed_at(lane, change) else { continue };
		for (name, definitions) in lane.properties_at(holder, names) {
			if removed.is_none_or(|removed| removed == name) {
				let keys = definitions.iter().map(|definition| definition.key);
				ledger.omitted_candidates.extend(keys.filter(|key| index.candidates.contains_key(key)));
			}
		}
	}
}
