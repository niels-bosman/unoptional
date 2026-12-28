use std::rc::Rc;

use tsrs_ast::Kind;

use crate::facts::Key;
use crate::lane::{About, Definition, Lane, Origins, Proof};
use crate::syntax::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Given {
	Value,
	Empty,
	Nothing,
}

pub struct Supply {
	literal: N,
	name: &'static str,
	written: Option<usize>,
	children: Vec<N>,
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

impl Supply {
	pub fn of(literal: N, name: &'static str) -> Supply {
		let written = literal.properties().iter().rposition(|&property| name_of(property) == name);
		let children = if name == "children" { children_in(literal) } else { Vec::new() };
		Supply { literal, name, written, children }
	}

	pub fn property(&self) -> Option<N> {
		self.written.map(|at| self.literal.properties()[at])
	}

	pub fn value(&self) -> Option<N> {
		self.property().and_then(value_in)
	}

	fn value_for(&self, proof: Proof) -> Option<N> {
		let method = self.property().filter(|&property| proof.about == About::Results && is_function(property));
		method.or_else(|| self.value())
	}

	fn spreads_after(&self) -> impl DoubleEndedIterator<Item = N> {
		let properties = self.literal.properties();
		let later = self.written.map_or(properties, |at| &properties[at + 1..]);
		later.iter().filter_map(|&property| spread_in(property))
	}

	fn last_spread(&self, lane: &mut Lane) -> Option<N> {
		self.spreads_after().rev().find(|&holder| lane.may_hold(holder, self.name))
	}

	pub fn copied(&self, lane: &mut Lane) -> &'static [Definition] {
		if let Some(holder) = self.last_spread(lane) {
			return lane.definitions_held(holder, self.name);
		}
		self.value().map_or(&[], |value| lane.definitions_copied(value))
	}

	pub fn origins(&self, lane: &mut Lane, proof: Proof) -> Rc<Origins> {
		if let Some(holder) = self.last_spread(lane) {
			return Rc::new(Origins {
				definitions: lane.definitions_spread(holder, self.name).to_vec(),
				packages: lane.package_giving(holder, self.name).into_iter().collect(),
			});
		}
		self.value_for(proof).map(|value| lane.origins_of(value, proof)).unwrap_or_default()
	}

	pub fn changed(&self, lane: &mut Lane) -> Vec<Key> {
		let spreads = self.literal.properties().iter().filter_map(|&property| spread_in(property));
		let held = spreads.flat_map(|holder| lane.definitions_held(holder, self.name));
		held.map(|definition| definition.key).collect()
	}

	fn is_present(&self, lane: &mut Lane, proof: Proof) -> bool {
		let is_held = if is(self.literal, Kind::JsxAttributes) {
			match self.last_spread(lane) {
				Some(holder) => lane.surely_holds(holder, self.name),
				None => self.written.is_some(),
			}
		} else {
			lane.surely_holds(self.literal, self.name)
		};
		is_held && !self.value().is_some_and(|value| lane.is_possibly_absent(value, proof))
	}

	fn may_be_null(&self, lane: &mut Lane, proof: Proof) -> bool {
		let mut holders = vec![self.literal];
		if is(self.literal, Kind::JsxAttributes) {
			holders = self.spreads_after().collect();
		}
		holders.into_iter().any(|holder| lane.may_hold_null(holder, self.name))
			|| self.value().is_some_and(|value| lane.is_possibly_absent(value, proof))
	}

	fn is_taken_by_clone(&self, lane: &mut Lane, proof: Proof) -> bool {
		if !is(self.literal, Kind::JsxAttributes) || proof.is_inside() {
			return false;
		}
		lane.props_cloned_around(self.literal).into_iter().any(|props| {
			let cloned = Supply::of(props, self.name).value();
			cloned.is_some_and(|value| lane.is_possibly_absent(value, proof))
		})
	}

	pub fn given(&self, lane: &mut Lane, proof: Proof) -> Given {
		if self.is_taken_by_clone(lane, proof) {
			return Given::Empty;
		}
		if !self.children.is_empty() {
			let is_absent = match self.children[..] {
				[only] if is(only, Kind::JsxExpression) => {
					only.expression().is_none_or(|value| lane.is_possibly_absent(value, proof))
				}
				_ => false,
			};
			return if is_absent { Given::Empty } else { Given::Value };
		}
		if proof.is_inside() {
			let is_untyped = self.value_for(proof).is_some_and(|value| lane.is_possibly_absent(value, proof));
			return if is_untyped { Given::Empty } else { Given::Value };
		}
		if !proof.against_null {
			return if self.is_present(lane, proof) { Given::Value } else { Given::Empty };
		}
		if self.may_be_null(lane, proof) {
			Given::Empty
		} else if self.written.is_some() || self.last_spread(lane).is_some() {
			Given::Value
		} else {
			Given::Nothing
		}
	}
}
