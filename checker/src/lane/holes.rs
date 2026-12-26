use tsrs_ast::{Kind, SymbolFlags};

use super::inferred::hands_on_what_it_gets;
use super::{Lane, Proof, is_any, parts_of};
use crate::syntax::*;

fn is_called_on(call: N, owner: &str, names: &[&str]) -> bool {
	let callee = callee_of(call);
	is_property_access(callee) && names.contains(&callee_name(callee)) && text_of(Some(callee_of(callee))) == owner
}

fn pretends_to_be_given(argument: N) -> bool {
	let bare = layers_of(argument).last().unwrap_or(argument);
	bare != argument && (is(bare, Kind::NullKeyword) || (is(bare, Kind::Identifier) && bare.text() == "undefined"))
}

pub(super) fn names_a_key(element: N, holder: N) -> bool {
	let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ArrayBindingPattern));
	is_call(holder)
		&& is_called_on(holder, "Object", &["entries"])
		&& pattern.is_some_and(|pattern| pattern.elements().first() == Some(&element))
}

impl Lane {
	pub(super) fn is_key_claimed(&mut self, access: N) -> bool {
		if !is(access, Kind::ElementAccessExpression) {
			return false;
		}
		let key = access.as_element_access_expression().argument_expression;
		let written = if is(key, Kind::Identifier) { self.step_back(key).unwrap_or(key) } else { key };
		let claim = layers_of(written).find(|layer| is(*layer, Kind::AsExpression));
		claim.and_then(|claim| Some((claim, claim.expression()?))).is_some_and(|(claim, given)| {
			let (claimed, given) = (self.type_at(claim), self.type_at(given));
			!self.checker.is_type_assignable_to_exported(given, claimed)
		})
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
		written.is_some_and(|&written| !self.is_present_at(written, Proof::OfTypes))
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
		call.arguments().iter().any(|&argument| pretends_to_be_given(argument))
			|| self.hands_on_untyped(call)
			|| (proof != Proof::AgainstNull && (self.lists_optional_fields(call) || self.writes_nothing(call)))
			|| self.may_be_another_overload(call, proof)
	}
}
