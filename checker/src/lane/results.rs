use tsrs_ast::Kind;
use tsrs_checker::TypeFlags;

use super::origins::{returned_by, values_of};
use super::proof::{About, Proof};
use super::{Definition, Lane, parts_of};
use crate::syntax::*;

impl Definition {
	pub fn about(self, proof: Proof) -> Definition {
		let key = match proof.about {
			About::Items => self.key.as_items(),
			About::Name => self.key.as_name(),
			About::Results => self.key.as_results(),
			About::Told => self.key.as_told(),
			_ => self.key,
		};
		Definition { key, ..self }
	}
}

impl Lane {
	pub(super) fn body_behind(&mut self, call: N) -> Option<N> {
		let declaration = self.declaration_called(call);
		declaration.filter(|declaration| declaration.body().is_some())
	}

	pub(super) fn is_doubtful_behind_overloads(&mut self, call: N, proof: Proof) -> bool {
		let overload =
			self.declaration_called(call).filter(|&function| is_function(function) && function.body().is_none());
		let written = overload
			.and_then(|overload| overload.symbol())
			.map_or(&[][..], |symbol| self.definitions_of_symbol(symbol));
		let functions = written.iter().map(|definition| definition.node).filter(|&node| is_function(node));
		functions.flat_map(returned_by).any(|value| self.is_untyped(value) || !self.is_told_at(value, proof))
	}

	pub(super) fn is_called_by_type(&mut self, call: N, proof: Proof) -> bool {
		let declaration = self.declaration_called(call).filter(|declaration| declaration.body().is_none());
		let t = self.type_at(call);
		declaration.is_some_and(|declaration| self.definition_of(declaration).is_some())
			&& self.arguments_of(t).into_iter().chain([t]).all(|held| self.is_present(held, proof))
	}

	fn functions_behind(&mut self, value: N) -> Vec<N> {
		match value.kind() {
			Kind::Identifier | Kind::PropertyAccessExpression => {
				let only = self.value_at(value.name().unwrap_or(value));
				only.map_or(
					Vec::new(),
					|only| if is_function(only.node) { vec![only.node] } else { values_held(only.node) },
				)
			}
			Kind::PropertyDeclaration => values_held(value),
			_ => branches_of(value),
		}
	}

	fn is_generic(&mut self, value: N) -> bool {
		let t = self.type_at(value);
		parts_of(t).iter().chain([&t]).any(|part| part.flags().intersects(TypeFlags::TypeParameter))
	}

	pub(super) fn feeds_of_results(&mut self, value: N) -> Vec<(N, About)> {
		if is_function(value) || is(value, Kind::GetAccessor) {
			let returned = returned_by(value).into_iter().filter(|&value| !self.is_generic(value));
			return returned.map(|value| (value, About::Value)).collect();
		}
		if is_call(value) {
			return self.passed_by_library(value, About::Results);
		}
		self.functions_behind(value).into_iter().map(|value| (value, About::Results)).collect()
	}

	pub(super) fn are_results_doubtful(&mut self, value: N, proof: Proof) -> bool {
		let bare = layers_of(value).last().unwrap_or(value);
		let feeds = self.feeds_of_results(bare);
		self.is_untyped(bare) || feeds.into_iter().any(|(value, of)| self.is_fed_doubtfully(value, of, proof))
	}
}

fn values_held(declaration: N) -> Vec<N> {
	let holds_a_value = matches!(
		declaration.kind(),
		Kind::VariableDeclaration
			| Kind::PropertyDeclaration
			| Kind::PropertyAssignment
			| Kind::ShorthandPropertyAssignment
	);
	if holds_a_value { values_of(declaration) } else { Vec::new() }
}
