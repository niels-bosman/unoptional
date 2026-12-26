use tsrs_ast::{Kind, SymbolFlags};

use super::inferred::hands_on_what_it_gets;
use super::{About, Lane, Proof, is_any, parts_of};
use crate::syntax::*;

pub(super) fn is_called_on(call: N, owner: &str, names: &[&str]) -> bool {
	let callee = callee_of(call);
	is_property_access(callee) && names.contains(&callee_name(callee)) && text_of(Some(callee_of(callee))) == owner
}

pub(super) fn names_a_key(element: N, holder: N) -> bool {
	let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ArrayBindingPattern));
	is_call(holder)
		&& is_called_on(holder, "Object", &["entries"])
		&& pattern.is_some_and(|pattern| pattern.elements().first() == Some(&element))
}

impl Lane {
	pub(super) fn pretends_to_be_given(&mut self, argument: N) -> bool {
		let bare = layers_of(argument).last().unwrap_or(argument);
		let missing = match bare.kind() {
			Kind::NullKeyword => Proof::AGAINST_NULL,
			Kind::Identifier if bare.text() == "undefined" => Proof::OF_TYPES,
			_ => return false,
		};
		bare != argument && (self.never_ends(argument) || self.is_present_at(argument, missing))
	}

	fn hands_on_untyped(&mut self, call: N) -> bool {
		let arguments = call.arguments();
		let given: Vec<usize> = (0..arguments.len()).filter(|&at| is_any(self.type_at(arguments[at]))).collect();
		!given.is_empty()
			&& self.declaration_called(call).is_some_and(|declaration| hands_on_what_it_gets(declaration, &given))
	}

	fn lists_optional_fields(&mut self, call: N) -> bool {
		let listed = call.arguments().first().filter(|_| is_called_on(call, "Object", &["entries", "values"]));
		listed.is_some_and(|&listed| {
			let t = self.type_at(listed);
			let fields = self.checker.get_properties_of_type(t);
			fields.iter().any(|field| field.flags().intersects(SymbolFlags::Optional))
		})
	}

	fn writes_nothing(&mut self, call: N) -> bool {
		let written = call.arguments().first().filter(|_| is_called_on(call, "JSON", &["stringify"]));
		written.is_some_and(|&written| !self.is_present_at(written, Proof::OF_TYPES))
	}

	fn may_be_another_overload(&mut self, call: N, proof: Proof) -> bool {
		let offered = self.signatures_offered(call);
		offered.len() > 1
			&& call.arguments().iter().any(|&argument| is_any(self.type_at(argument)))
			&& offered.iter().any(|&signature| {
				let result = self.checker.get_return_type_of_signature(signature);
				!self.is_present(result, proof)
			})
	}

	pub(super) fn may_be_undone(&mut self, holder: N, name: &str) -> bool {
		let made = self.step_back(holder).filter(|&made| is(made, Kind::ObjectLiteralExpression));
		let Some(literal) = made else { return false };
		for &property in literal.properties().iter().rev() {
			if name_of(property) == name {
				return false;
			}
			if !is(property, Kind::SpreadAssignment) {
				continue;
			}
			let Some(spread) = property.expression() else { continue };
			let t = self.type_at(spread);
			let parts = if t.is_union() { parts_of(t).to_vec() } else { vec![t] };
			let count = parts.len();
			let held: Vec<_> =
				parts.into_iter().filter_map(|part| self.checker.get_property_of_type(part, name)).collect();
			if held.iter().any(|field| field.flags().intersects(SymbolFlags::Optional)) {
				return true;
			}
			if held.len() == count {
				return false;
			}
		}
		false
	}

	pub(super) fn claims_too_much(&mut self, call: N, proof: Proof) -> bool {
		(call.arguments().iter().any(|&argument| self.pretends_to_be_given(argument))
			&& self.handed_on(call, About::Items, None).is_empty())
			|| self.hands_on_untyped(call)
			|| (!proof.against_null && (self.lists_optional_fields(call) || self.writes_nothing(call)))
			|| self.may_be_another_overload(call, proof)
	}
}
