use tsrs_ast::{Kind, NodeFlags};
use tsrs_checker::TypeFlags;

use super::origins::returned_by;
use super::{Lane, Proof};
use crate::syntax::*;

pub(super) fn statements_in(function: N, kind: Kind) -> Vec<N> {
	fn collect(node: N, kind: Kind, found: &mut Vec<N>) {
		for child in children(node).into_iter().filter(|&child| !is_function(child)) {
			if is(child, kind) {
				found.push(child);
			}
			collect(child, kind, found);
		}
	}
	let mut found = Vec::new();
	function.body().into_iter().for_each(|body| collect(body, kind, &mut found));
	found
}

pub(super) fn may_end_without_return(function: N) -> bool {
	function.flags().intersects(NodeFlags::HasImplicitReturn)
		&& function.body().is_some_and(|body| is(body, Kind::Block))
		&& !returned_by(function).is_empty()
}

pub(super) fn choices_of(function: N) -> Vec<N> {
	if !may_end_without_return(function) {
		return Vec::new();
	}
	let choices = statements_in(function, Kind::SwitchStatement).into_iter();
	let open = choices.filter(|&choice| !contains(choice, &|node| is(node, Kind::DefaultClause)));
	open.filter_map(|choice| choice.expression()).collect()
}

impl Lane {
	pub(super) fn may_return_nothing(&mut self, function: N) -> bool {
		may_end_without_return(function)
			&& choices_of(function).is_empty()
			&& !statements_in(function, Kind::CallExpression)
				.into_iter()
				.any(|call| self.type_at(call).flags().intersects(TypeFlags::Never))
	}

	pub(super) fn key_looked_up(&mut self, access: N, proof: Proof) -> Option<N> {
		let is_lookup = is(access, Kind::ElementAccessExpression) && !proof.against_null;
		let key = is_lookup.then(|| access.as_element_access_expression().argument_expression)?;
		let is_written = matches!(key.kind(), Kind::StringLiteral | Kind::NumericLiteral);
		(!is_written && !self.is_item(access)).then_some(key)
	}
}
