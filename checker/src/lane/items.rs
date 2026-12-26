use tsrs_ast::Kind;
use tsrs_checker::{TypeFlags, is_tuple_type_exported};

use super::later::{has_holes, settled_by};
use super::loopholes::is_unknown;
use super::proof::{About, Proof};
use super::{Lane, is_any};
use crate::syntax::*;

const GIVE_THEIR_FIRST: [&str; 3] = ["Iterable", "Iterator", "Generator"];

fn is_made_empty(value: N) -> bool {
	is(value, Kind::NewExpression)
		&& value.arguments().is_empty()
		&& matches!(callee_name(callee_of(value)), "Array" | "Map" | "Set" | "WeakMap" | "WeakSet")
}

pub(super) fn lists_own_keys(value: N) -> bool {
	let bare = layers_of(value).last().unwrap_or(value);
	is_call(bare)
		&& matches!(callee_name(callee_of(bare)), "entries" | "keys")
		&& is_property_access(callee_of(bare))
		&& text_of(Some(callee_of(callee_of(bare)))) == "Object"
}

impl Lane {
	fn holds_untyped(&mut self, value: N) -> bool {
		let t = self.type_at(value);
		let t = self.checker.get_non_nullable_type(t);
		let gives_first =
			t.symbol().is_some_and(|symbol| GIVE_THEIR_FIRST.iter().any(|end| symbol.name().ends_with(end)));
		let held = if gives_first { 1 } else { usize::MAX };
		is_unknown(t) || (!is_made_empty(value) && self.arguments_of(t).into_iter().take(held).any(is_any))
	}

	pub(super) fn is_claimed(&mut self, cast: N, proof: Proof) -> bool {
		let cast_of = |cast: N| is(cast, Kind::AsExpression).then(|| cast.expression()).flatten();
		let Some(before) = cast_of(cast) else { return false };
		let (claimed, given) = (self.type_at(cast), self.type_at(before));
		let given = self.checker.get_non_nullable_type(given);
		if proof.about == About::Name {
			return !lists_own_keys(before) && !self.checker.is_type_assignable_to_exported(given, claimed);
		}
		if is_tuple_type_exported(claimed) && !is_tuple_type_exported(given) {
			return true;
		}
		if is_made_empty(before) {
			return false;
		}
		let held = self.arguments_of(claimed);
		let own = self.arguments_of(given).into_iter().filter(|own| !own.flags().intersects(TypeFlags::Never));
		own.into_iter().any(|own| !self.is_present(own, proof) && held.iter().any(|&held| self.is_present(held, proof)))
	}

	pub(super) fn is_item(&mut self, access: N) -> bool {
		let t = self.type_at(callee_of(access));
		let t = self.checker.get_non_nullable_type(t);
		!self.checker.get_index_infos_of_type_exported(t).is_empty()
	}

	pub(super) fn is_sure_item(&mut self, access: N, proof: Proof) -> bool {
		if is_property_access(access) {
			return self.is_kept_by_library(access) && self.is_declared_as_present(access, proof);
		}
		let t = self.type_at(callee_of(access));
		let t = self.checker.get_non_nullable_type(t);
		self.is_item(access) && self.arguments_of(t).into_iter().all(|held| self.is_present(held, proof))
	}

	pub(super) fn may_be_value_of(&mut self, value: N, read: N) -> bool {
		let (given, wanted) = (self.type_at(value), self.type_at(read));
		self.checker.is_type_assignable_to_exported(given, wanted)
	}

	fn is_made_unsure(&mut self, made: N) -> bool {
		is_call_or_new(made)
			&& (has_holes(made)
				|| settled_by(made)
					.handed
					.into_iter()
					.any(|settle| self.is_called_unchecked(settle, &[]) == Some(true)))
	}

	pub(super) fn are_items_doubtful(&mut self, list: N, proof: Proof) -> bool {
		let bare = layers_of(list).last().unwrap_or(list);
		layers_of(list).any(|layer| self.holds_untyped(layer) || self.is_claimed(layer, proof))
			|| (proof.about == About::Items && self.is_made_unsure(bare))
			|| self.is_holder_doubtful(list, proof)
			|| self.feeds_of_items(bare, proof).into_iter().any(|(value, of)| {
				let is_told = of == About::Value && self.admits_absence(bare, value, proof);
				self.is_fed_doubtfully(value, of, if is_told { proof.on(About::Holder) } else { proof })
			})
	}

	fn admits_absence(&mut self, list: N, value: N, proof: Proof) -> bool {
		let t = self.type_at(list);
		!self.is_present_at(value, proof) && self.arguments_of(t).into_iter().any(|held| !self.is_present(held, proof))
	}

	pub(super) fn is_fed_doubtfully(&mut self, value: N, of: About, asked: Proof) -> bool {
		let is_within = asked.about == About::Holder;
		match of {
			About::Items if is_within => self.is_doubtful(value, asked),
			About::Items | About::Holder | About::Results => self.is_doubtful(value, asked.on(of)),
			_ if is_within => self.is_untyped(value) || self.is_holder_doubtful(value, asked.on(of)),
			_ => self.may_be_absent(value, asked.on(of)),
		}
	}
}
