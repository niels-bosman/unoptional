use tsrs_ast::Kind;
use tsrs_checker::TypeFlags;

use super::doubt::is_made_from_nothing;
use super::doubts::Asked;
use super::origins::{returned_by, values_written};
use super::proof::Proof;
use super::{Lane, SEARCH_DEPTH, T, parts_of};
use crate::facts::Key;
use crate::syntax::*;

impl Lane {
	fn leaves_a_type_open(&mut self, t: T, depth: usize) -> bool {
		t.flags().intersects(TypeFlags::Instantiable)
			|| depth > 0
				&& (parts_of(t).iter().any(|&part| self.leaves_a_type_open(part, depth - 1))
					|| self.arguments_of(t).into_iter().any(|part| self.leaves_a_type_open(part, depth - 1)))
	}

	fn rests_on_untyped(&mut self, value: N, proof: Proof, depth: usize) -> bool {
		sources_of(value).into_iter().any(|source| self.is_source_untyped(source, proof, depth))
	}

	fn is_source_untyped(&mut self, value: N, proof: Proof, depth: usize) -> bool {
		let bare = layers_of(value).last().unwrap_or(value);
		if self.is_untyped(bare) && !is_made_from_nothing(bare) {
			let wanted = if bare == value { self.expected_at(value) } else { Some(self.type_at(value)) };
			return wanted.is_some_and(|wanted| self.leaves_a_type_open(wanted, SEARCH_DEPTH));
		}
		if depth == 0 {
			return false;
		}
		let inside: Vec<_> = match bare.kind() {
			Kind::ObjectLiteralExpression => bare
				.properties()
				.iter()
				.flat_map(|&property| values_written(property))
				.map(|value| (value, proof))
				.collect(),
			Kind::ArrayLiteralExpression => bare.elements().iter().map(|&value| (value, proof)).collect(),
			_ => self.values_behind(bare, proof).into_iter().map(|(value, of)| (value, proof.on(of))).collect(),
		};
		inside.into_iter().any(|(value, proof)| self.rests_on_untyped(value, proof, depth - 1))
	}

	pub fn types_handed_out_by(&mut self, call: N) -> Vec<Key> {
		let Some(function) = self.body_behind(call) else { return Vec::new() };
		let is_untyped = self.remembered((function, Asked::Untyped), Proof::OF_TYPES, |lane| {
			returned_by(function).into_iter().any(|value| lane.rests_on_untyped(value, Proof::OF_TYPES, SEARCH_DEPTH))
		});
		if !is_untyped {
			return Vec::new();
		}
		let t = self.type_at(call);
		let held = self.property_types_of(t);
		held.into_iter().chain([t]).flat_map(|t| self.workspace_types_in(t)).copied().collect()
	}
}
