use tsrs_ast::Kind;

use super::choices::{choices_of, statements_in};
use super::handing::leaves_returned;
use super::later::{assigned_later, settles_later, taken_later};
use super::{About, Lane, Proof};
use crate::syntax::*;

pub(super) fn declaration_around(name: N) -> Option<N> {
	std::iter::once(name).chain(ancestors(name)).find(|&node| {
		!matches!(node.kind(), Kind::BindingElement | Kind::ObjectBindingPattern | Kind::ArrayBindingPattern)
	})
}

fn list_walked_by(variable: N) -> Option<N> {
	let walked = variable.parent().and_then(|list| list.parent()).filter(|&around| is(around, Kind::ForOfStatement))?;
	Some(walked.as_for_in_or_of_statement().expression)
}

pub(super) fn returned_by(function: N) -> Vec<N> {
	match function.body() {
		Some(body) if is(body, Kind::Block) => {
			let returned = statements_in(function, Kind::ReturnStatement).into_iter();
			returned.filter_map(|returned| returned.expression()).collect()
		}
		body => body.into_iter().collect(),
	}
}

pub(super) fn yielded_by(function: N) -> Vec<(N, About)> {
	let yields = statements_in(function, Kind::YieldExpression).into_iter();
	let given = yields.filter_map(|given| {
		let is_list = given.as_yield_expression().asterisk_token.is_some();
		Some((given.expression()?, if is_list { About::Items } else { About::Value }))
	});
	given.collect()
}

pub(super) fn may_change(declaration: N) -> bool {
	matches!(declaration.kind(), Kind::VariableDeclaration | Kind::Parameter | Kind::BindingElement)
}

pub(super) fn values_of(declaration: N) -> Vec<N> {
	let is_shorthand = is(declaration, Kind::ShorthandPropertyAssignment);
	let first = if is_shorthand { declaration.name() } else { declaration.initializer() }.into_iter();
	first.chain(may_change(declaration).then(|| assigned_later(declaration)).into_iter().flatten()).collect()
}

pub(super) fn values_written(property: N) -> Vec<N> {
	let is_written = matches!(property.kind(), Kind::PropertyAssignment | Kind::ShorthandPropertyAssignment);
	if is_written { values_of(property) } else { Vec::new() }
}

impl Lane {
	fn list_behind(&mut self, parameter: N) -> Option<N> {
		let (function, at) = place_among_parameters(parameter)?;
		let call = function.parent().filter(|&call| is_call(call) && is_property_access(callee_of(call)))?;
		let first = usize::from(callee_name(callee_of(call)) == "reduce");
		let walked = self.type_at(callee_of(callee_of(call)));
		let has_keys = walked.symbol().is_some_and(|symbol| symbol.name().contains("Map"));
		let declaration = self.declaration_called(call).filter(|_| at == first || (at == 1 && has_keys))?;
		self.definition_of(declaration).is_none().then(|| callee_of(callee_of(call)))
	}

	pub(super) fn value_behind(&mut self, name: N) -> Option<N> {
		let declaration = declaration_around(name)?;
		match declaration.kind() {
			Kind::VariableDeclaration => declaration.initializer().or_else(|| list_walked_by(declaration)),
			Kind::Parameter => self.list_behind(declaration),
			_ => None,
		}
	}

	pub(super) fn step_back(&mut self, value: N) -> Option<N> {
		match value.kind() {
			Kind::Identifier => {
				let only = self.value_at(value)?;
				self.value_behind(only.node)
			}
			Kind::PropertyAccessExpression
			| Kind::ElementAccessExpression
			| Kind::CallExpression
			| Kind::AwaitExpression
			| Kind::ParenthesizedExpression
			| Kind::NonNullExpression
			| Kind::AsExpression
			| Kind::TypeAssertionExpression
			| Kind::SatisfiesExpression => value.expression(),
			_ => None,
		}
	}

	pub(super) fn values_behind(&mut self, value: N, proof: Proof) -> Vec<(N, About)> {
		let as_given = |values: Vec<N>| values.into_iter().map(|value| (value, proof.about)).collect::<Vec<_>>();
		match value.kind() {
			_ if proof.about == About::Items => self.feeds_of_items(value, proof),
			_ if proof.about == About::Results => self.feeds_of_results(value),
			Kind::Identifier => {
				let Some(only) = self.value_at(value) else { return Vec::new() };
				let mut found = self.feeds_of_name(only.node, proof);
				if may_change(only.node) {
					found.extend(as_given(values_of(only.node)));
					found.extend(self.feeds_taken_later(taken_later(only.node), proof));
				}
				found
			}
			Kind::AwaitExpression => as_given(value.expression().into_iter().collect()),
			Kind::ElementAccessExpression if self.is_item(value) => vec![(callee_of(value), About::Items)],
			Kind::ElementAccessExpression => {
				self.key_looked_up(value, proof).into_iter().map(|key| (key, About::Name)).collect()
			}
			Kind::CallExpression => match self.body_behind(value) {
				Some(function) => {
					let choices = choices_of(function).into_iter().filter(|_| !proof.against_null);
					let choices = choices.map(|choice| (choice, About::Name));
					as_given(leaves_returned(function)).into_iter().chain(choices).collect()
				}
				None if self.is_called_by_type(value, proof) => vec![(callee_of(value), About::Results)],
				None => self.passed_by_library(value, proof.about),
			},
			Kind::NewExpression if settles_later(value) => self.feeds_of_items(value, proof),
			Kind::PropertyAccessExpression => {
				as_given(self.value_at(value).map_or(Vec::new(), |only| values_written(only.node)))
			}
			_ => as_given(branches_of(value)),
		}
	}
}
