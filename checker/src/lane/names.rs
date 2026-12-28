use tsrs_ast::{Kind, Symbol};
use tsrs_core::P;

use super::Lane;
use super::claims::{is_filled_later, is_never_set, is_only_claimed, is_read_early};
use super::doubts::Asked;
use super::holes::names_a_key;
use super::later::{Taken, taken_later};
use super::loopholes::is_filled_unchecked;
use super::origins::{may_change, values_of};
use super::proof::{About, Proof};
use crate::syntax::*;

impl Lane {
	pub(super) fn is_made_doubtful(&mut self, declaration: N, proof: Proof) -> bool {
		if !(proof.against_null || proof.is_about_items())
			&& (is_only_claimed(declaration) || (!self.checks_fields && is_never_set(declaration)))
		{
			return true;
		}
		if is_filled_later(declaration)
			|| (is(declaration, Kind::PropertyDeclaration) && self.is_open_to_markup(declaration))
		{
			return true;
		}
		self.remembered((declaration, Asked::Value), proof, |lane| {
			values_of(declaration).into_iter().any(|value| lane.may_be_absent(value, proof))
		})
	}

	pub(super) fn is_field_doubtful(&mut self, field: P<Symbol>, proof: Proof) -> bool {
		is_filled_unchecked(field)
			|| field.declarations().iter().any(|&field| match field.kind() {
				Kind::PropertyAssignment | Kind::ShorthandPropertyAssignment | Kind::PropertyDeclaration => {
					self.is_made_doubtful(field, proof)
				}
				Kind::GetAccessor => self.returns_doubtful(field, proof),
				_ => false,
			})
	}

	fn is_taken_doubtful(&mut self, pattern: N, taken: &str, proof: Proof) -> bool {
		let t = self.type_at(pattern);
		let field = self.checker.get_property_of_type(t, taken);
		field.is_some_and(|field| self.is_field_doubtful(field, proof))
	}

	fn is_set_to_doubt(&mut self, declaration: N, proof: Proof) -> bool {
		self.remembered((declaration, Asked::Whole), proof, |lane| {
			let taken = taken_later(declaration);
			taken.iter().any(|taken| matches!(taken, Taken::Somehow))
				|| lane.feeds_taken_later(taken, proof).into_iter().any(|(value, of)| {
					if of == About::Value {
						lane.is_wrongly_told(value, proof)
					} else {
						lane.is_fed_doubtfully(value, of, proof)
					}
				})
				|| values_of(declaration).into_iter().any(|value| lane.is_wrongly_told(value, proof))
		})
	}

	pub(super) fn is_name_doubtful(&mut self, name: N, proof: Proof) -> bool {
		let Some(only) = self.value_at(name) else { return self.is_declared_twice(name) };
		if may_change(only.node) && self.is_set_to_doubt(only.node, proof) {
			return true;
		}
		match only.node.kind() {
			Kind::VariableDeclaration => {
				let list = only.node.initializer().is_none().then(|| self.value_behind(only.node)).flatten();
				list.is_some_and(|list| self.is_holder_doubtful(list, proof))
					|| (!proof.against_null && is_read_early(only.node, name))
					|| (self.is_declared_as_present(name, proof)
						&& (self.is_fed_by_doubt(only.node, proof) || self.is_made_doubtful(only.node, proof)))
			}
			Kind::BindingElement if proof.against_null || only.node.initializer().is_none() => {
				let pattern = only.node.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern));
				let taken = text_of(only.node.property_name().or(only.node.name()));
				let holder = self.value_behind(only.node).filter(|&holder| !names_a_key(only.node, holder));
				pattern.is_some_and(|pattern| {
					self.is_looked_up(pattern, taken)
						|| (proof.against_null && self.is_left_out_by_library(pattern, taken))
						|| (self.is_declared_as_present(name, proof) && self.is_taken_doubtful(pattern, taken, proof))
				}) || holder
					.is_some_and(|holder| self.is_untyped(holder) || self.is_taken_from_doubt(only.node, holder, proof))
					|| self.front_of_setter(only.node).is_unchecked
					|| (self.is_declared_as_present(name, proof) && self.is_fed_by_doubt(only.node, proof))
			}
			Kind::Parameter => {
				let holder = self.value_behind(only.node);
				self.is_given_unchecked(only.node)
					|| (proof.against_null && self.is_argument_left_out_by_library(only.node))
					|| is_filled_by_framework(only.node)
					|| only.node.parent().is_some_and(|function| self.is_open_to_markup(function))
					|| holder.is_some_and(|holder| self.is_holder_doubtful(holder, proof))
					|| (self.is_declared_as_present(name, proof) && self.is_fed_by_doubt(only.node, proof))
			}
			_ => false,
		}
	}

	fn is_declared_twice(&mut self, name: N) -> bool {
		let variables = self.definitions_at(name).iter().filter(|one| is(one.node, Kind::VariableDeclaration));
		variables.count() > 1
	}

	fn is_fed_by_doubt(&mut self, declaration: N, proof: Proof) -> bool {
		let feeds = self.feeds_of_name(declaration, proof);
		feeds.into_iter().any(|(value, of)| self.is_fed_doubtfully(value, of, proof))
	}
}
