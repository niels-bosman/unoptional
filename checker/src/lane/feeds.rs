use tsrs_ast::{Kind, Symbol};
use tsrs_checker::is_tuple_type_exported;
use tsrs_core::P;

use super::Lane;
use super::items::lists_own_keys;
use super::later::{Taken, filled_later, item_given, set_by_setter, settled_by};
use super::origins::{may_change, returned_by, values_of, values_written, yielded_by};
use super::proof::{About, Proof};
use crate::syntax::*;

fn as_items(values: impl IntoIterator<Item = N>) -> Vec<(N, About)> {
	values.into_iter().map(|value| (value, About::Items)).collect()
}

impl Lane {
	fn values_placed(&mut self, holder: N, at: usize, proof: Proof) -> Vec<(N, About)> {
		let bare = layers_of(holder).last().unwrap_or(holder);
		let t = self.type_at(holder);
		if !is_tuple_type_exported(t) || layers_of(holder).any(|layer| self.is_claimed(layer, proof)) {
			return as_items([holder]);
		}
		match bare.kind() {
			Kind::ArrayLiteralExpression => {
				bare.elements().get(at).map(|&value| (value, proof.about)).into_iter().collect()
			}
			Kind::AwaitExpression => {
				bare.expression().map_or(Vec::new(), |value| self.values_placed_by_call(value, at, proof))
			}
			_ => self.values_placed_by_call(bare, at, proof),
		}
	}

	pub(super) fn feeds_taken_later(&mut self, taken: Vec<Taken>, proof: Proof) -> Vec<(N, About)> {
		let lists = taken.into_iter().filter_map(|taken| match taken {
			Taken::From(list, at) => Some((list, at)),
			Taken::Somehow => None,
		});
		lists.flat_map(|(list, at)| self.values_placed(list, at, proof)).collect()
	}

	fn values_placed_by_call(&mut self, call: N, at: usize, proof: Proof) -> Vec<(N, About)> {
		if !is_call(call) {
			return Vec::new();
		}
		let given = match self.body_behind(call) {
			Some(function) => as_items(returned_by(function)),
			None => self.handed_on(call, proof.about, Some(at)),
		};
		let placed = |&(value, _): &(N, About)| {
			let list = layers_of(value).last().filter(|&list| is(list, Kind::ArrayLiteralExpression));
			list.and_then(|list| list.elements().get(at).copied())
		};
		let is_made_here = self.body_behind(call).is_some();
		given
			.iter()
			.filter_map(|given| placed(given).map(|value| (value, proof.about)).or((!is_made_here).then_some(*given)))
			.collect()
	}

	pub(super) fn property_taken(&mut self, element: N) -> Option<P<Symbol>> {
		let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern))?;
		let t = self.type_at(pattern);
		self.checker.get_property_of_type(t, text_of(element.property_name().or(element.name())))
	}

	fn values_taken(&mut self, element: N, proof: Proof) -> Vec<(N, About)> {
		let Some(property) = self.property_taken(element) else { return Vec::new() };
		let declared = self.checker.get_type_of_symbol(property);
		match self.definitions_of_symbol(property) {
			[only] if proof.about == About::Items || self.is_present(declared, proof) => {
				values_written(only.node).into_iter().map(|value| (value, proof.about)).collect()
			}
			_ => Vec::new(),
		}
	}

	pub(super) fn feeds_of_name(&mut self, declaration: N, proof: Proof) -> Vec<(N, About)> {
		let Some(behind) = self.value_behind(declaration) else { return Vec::new() };
		let pattern = declaration.parent().filter(|&pattern| is(pattern, Kind::ArrayBindingPattern));
		match declaration.kind() {
			Kind::BindingElement if let Some(pattern) = pattern => {
				let at = pattern.elements().iter().position(|&element| element == declaration).unwrap_or(0);
				if pattern.parent().and_then(|around| around.initializer()) != Some(behind) {
					return if at == 0 && lists_own_keys(behind) { Vec::new() } else { as_items([behind]) };
				}
				let mut found = self.values_placed(behind, at, proof);
				let given = set_by_setter(declaration).values.into_iter().flat_map(|given| self.values_given(given));
				let given: Vec<N> = given.collect();
				let given = given.into_iter();
				found.extend(
					given
						.filter(|&value| self.is_untyped(value) || self.is_present_at(value, proof))
						.map(|value| (value, proof.about)),
				);
				found
			}
			Kind::BindingElement => self.values_taken(declaration, proof),
			Kind::VariableDeclaration if declaration.initializer().is_some() => Vec::new(),
			Kind::VariableDeclaration | Kind::Parameter => as_items([behind]),
			_ => Vec::new(),
		}
	}

	fn feeds_of_call(&mut self, call: N) -> Vec<(N, About)> {
		if let Some(function) = self.body_behind(call).filter(|_| is_call(call)) {
			let mut found = as_items(self.values_returned_to(call, function));
			found.extend(yielded_by(function));
			return found;
		}
		let mut found = self.passed_by_library(call, About::Items);
		found.extend(settled_by(call).values.into_iter().map(|value| (value, About::Value)));
		found
	}

	fn is_tuple(&mut self, value: N) -> bool {
		let bare = layers_of(value).last().unwrap_or(value);
		let t = self.type_at(bare);
		is(bare, Kind::ArrayLiteralExpression) && is_tuple_type_exported(t)
	}

	pub(super) fn feeds_of_items(&mut self, list: N, proof: Proof) -> Vec<(N, About)> {
		let feeds = self.feeds_inside(list, proof).into_iter();
		let taken_apart = feeds.map(|(value, of)| match of {
			About::Value if self.is_tuple(value) => (value, About::Items),
			_ => (value, of),
		});
		taken_apart.collect()
	}

	fn feeds_inside(&mut self, list: N, proof: Proof) -> Vec<(N, About)> {
		match list.kind() {
			Kind::Identifier | Kind::PropertyAccessExpression => {
				let Some(only) = self.value_at(list.name().unwrap_or(list)) else { return Vec::new() };
				let mut found = self.feeds_of_name(only.node, proof.on(About::Items));
				if may_change(only.node)
					|| matches!(only.node.kind(), Kind::PropertyAssignment | Kind::PropertyDeclaration)
				{
					found.extend(as_items(
						values_of(only.node).into_iter().filter(|&value| self.may_be_value_of(value, list)),
					));
					found.extend(filled_later(only.node));
				}
				found
			}
			Kind::ElementAccessExpression if !self.is_item(list) => Vec::new(),
			Kind::ElementAccessExpression | Kind::AwaitExpression => as_items(list.expression()),
			Kind::CallExpression | Kind::NewExpression => self.feeds_of_call(list),
			Kind::ArrayLiteralExpression => list.elements().iter().map(|&value| item_given(value)).collect(),
			Kind::ObjectLiteralExpression
				if self.expected_at(list).is_some_and(|wanted| self.takes_any_name(wanted)) =>
			{
				let properties = list.properties().iter();
				let given = properties.filter_map(|&property| match property.kind() {
					Kind::SpreadAssignment => Some((property.expression()?, About::Items)),
					Kind::PropertyAssignment => Some((property.initializer()?, About::Value)),
					_ => None,
				});
				given.collect()
			}
			_ => as_items(sources_of(list).into_iter().filter(|&source| source != list)),
		}
	}
}
