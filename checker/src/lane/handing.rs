use tsrs_ast::Kind;

use super::Lane;
use super::behind::Handed;
use super::choices::{may_end_without_return, statements_in};
use super::later::{assigned_later, taken_later};
use super::origins::{returned_by, yielded_by};
use super::proof::{About, Proof};
use crate::syntax::*;

fn leaves_of(value: N) -> Vec<N> {
	if is(value, Kind::ParenthesizedExpression) {
		return value.expression().map_or(Vec::new(), leaves_of);
	}
	let branches = branches_of(value);
	if branches.is_empty() { vec![value] } else { branches.into_iter().flat_map(leaves_of).collect() }
}

pub(super) fn leaves_returned(function: N) -> Vec<N> {
	returned_by(function).into_iter().flat_map(leaves_of).collect()
}

pub(super) fn always_returns(function: N) -> bool {
	let gives_nothing = |returned: N| returned.expression().is_none();
	!returned_by(function).is_empty()
		&& !may_end_without_return(function)
		&& !has_modifier(function, Kind::AsyncKeyword)
		&& yielded_by(function).is_empty()
		&& !statements_in(function, Kind::ReturnStatement).into_iter().any(gives_nothing)
}

pub(super) fn argument_for(call: N, function: N, parameter: N) -> Option<N> {
	let (owner, at) = place_among_parameters(parameter)?;
	let is_plain = parameter.initializer().is_none()
		&& parameter.as_parameter_declaration().dot_dot_dot_token().is_none()
		&& assigned_later(parameter).is_empty()
		&& taken_later(parameter).is_empty();
	let has_this = function.parameters().first().is_some_and(|&first| name_of(first) == "this");
	let given = call.arguments().get(..=at)?;
	let is_spread = given.iter().any(|&argument| is(argument, Kind::SpreadElement));
	(owner == function && is_plain && !has_this && !is_spread).then(|| given[at])
}

impl Lane {
	pub(super) fn values_returned_to(&mut self, call: N, function: N) -> Vec<N> {
		let leaves = leaves_returned(function).into_iter();
		let handed = leaves.map(|leaf| {
			let only = self.value_at(leaf).filter(|_| is(leaf, Kind::Identifier));
			only.and_then(|only| argument_for(call, function, only.node)).unwrap_or(leaf)
		});
		handed.collect()
	}

	pub(super) fn is_handed_doubt(&mut self, call: N, proof: Proof) -> bool {
		self.handed_to(call, proof).into_iter().any(|Handed { argument, parameter, proof }| {
			if proof.about != About::Value && proof.about != About::Default {
				self.is_doubtful(argument, proof)
			} else if self.is_left_to_callers(parameter, proof) {
				self.is_wrongly_told(argument, proof)
			} else {
				self.may_be_absent(argument, proof)
			}
		})
	}
}
