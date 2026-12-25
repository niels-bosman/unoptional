use tsrs_ast::{Kind, Symbol, SymbolFlags, get_source_file_of_node};
use tsrs_checker::TypeFlags;
use tsrs_core::P;

use super::inferred::invents_its_result;
use super::{Lane, Proof, T, is_any};
use crate::facts::Key;
use crate::syntax::*;

const PICKS_BY_NAME: &str = "pick";

const FORMS: &str = "/react-hook-form/";

const ENVIRONMENTS: [&str; 2] = ["ProcessEnv", "ImportMetaEnv"];

fn picks_any_name(call: N) -> bool {
	let is_written = |&name: &N| is(name, Kind::StringLiteral);
	callee_name(callee_of(call)) == PICKS_BY_NAME
		&& !call.arguments().iter().skip(1).all(|name| match name.kind() {
			Kind::ArrayLiteralExpression => name.elements().iter().all(is_written),
			_ => is_written(name),
		})
}

fn is_declared_by_forms(declaration: N) -> bool {
	get_source_file_of_node(declaration).is_some_and(|file| file.get().file_name().contains(FORMS))
}

fn reads_a_form(call: N, declaration: N) -> bool {
	matches!(callee_name(callee_of(call)), "getValues" | "useWatch" | "watch") && is_declared_by_forms(declaration)
}

fn is_declared_by_environments(declaration: N) -> bool {
	declaration
		.parent()
		.is_some_and(|holder| is(holder, Kind::InterfaceDeclaration) && ENVIRONMENTS.contains(&name_of(holder)))
}

pub(super) fn is_filled_unchecked(property: P<Symbol>) -> bool {
	property.declarations().iter().any(|&declaration| {
		is_declared_by_environments(declaration) || (property.name() == "value" && is_declared_by_forms(declaration))
	})
}

fn is_unknown(t: T) -> bool {
	is_any(t) || t.flags().intersects(TypeFlags::Unknown)
}

impl Lane {
	pub(super) fn is_untyped(&mut self, value: N) -> bool {
		is_unknown(self.type_at(value))
	}

	pub(super) fn is_asked_needlessly(&mut self, access: N) -> bool {
		access.question_dot_token().is_some()
			&& access.expression().is_some_and(|holder| self.is_declared_present(holder))
	}

	pub(super) fn asks_needlessly(&mut self, value: N) -> bool {
		let bare = layers_of(value).last().unwrap_or(value);
		let branches = branches_of(bare);
		if !branches.is_empty() {
			return branches.into_iter().any(|branch| self.asks_needlessly(branch));
		}
		let mut at = bare;
		while matches!(at.kind(), Kind::PropertyAccessExpression | Kind::ElementAccessExpression | Kind::CallExpression)
		{
			if self.is_asked_needlessly(at) {
				return true;
			}
			at = callee_of(at);
		}
		false
	}

	fn is_declared_present(&mut self, holder: N) -> bool {
		let declared = match self.symbol_at(holder) {
			Some(symbol) => self.checker.get_type_of_symbol(symbol),
			None => self.type_at(holder),
		};
		!is_any(declared) && self.checker.get_non_nullable_type(declared) == declared
	}

	pub(super) fn is_declared_as_present(&mut self, name: N, proof: Proof) -> bool {
		let name = if is_property_access(name) { name.name().unwrap_or(name) } else { name };
		self.symbol_at(name).is_some_and(|symbol| {
			let declared = self.checker.get_type_of_symbol(symbol);
			let may_be_left_out = proof != Proof::AgainstNull && symbol.flags().intersects(SymbolFlags::Optional);
			!may_be_left_out && self.is_present(declared, proof)
		})
	}

	pub(super) fn is_looked_up(&mut self, holder: N, name: &str) -> bool {
		let t = self.type_at(holder);
		match self.checker.get_property_of_type(t, name) {
			Some(property) => is_filled_unchecked(property),
			None => !self.checker.get_index_infos_of_type_exported(t).is_empty(),
		}
	}

	pub(super) fn is_given_unchecked(&mut self, parameter: N) -> bool {
		let Some(function) = parameter.parent() else { return false };
		let Some(at) = function.parameters().iter().position(|&one| one == parameter) else { return false };
		let mut signatures = Vec::new();
		if is(function, Kind::MethodDeclaration) {
			for base in function.parent().into_iter().flat_map(bases_of) {
				let t = self.type_at(base);
				if let Some(inherited) = self.checker.get_property_of_type(t, name_of(function)) {
					let t = self.checker.get_type_of_symbol(inherited);
					self.signatures_in(t, &mut signatures);
				}
			}
		} else if matches!(function.kind(), Kind::ArrowFunction | Kind::FunctionExpression)
			&& let Some(expected) = self.expected_at(function)
		{
			self.signatures_in(expected, &mut signatures);
		}
		signatures.into_iter().any(|signature| {
			let is_taken = at < signature.parameters().len() || signature.has_rest_parameter();
			is_taken && is_unknown(self.checker.get_type_at_position_exported(signature, at))
		})
	}

	pub(super) fn hides_empty(&mut self, value: N, proof: Proof) -> bool {
		let bare = layers_of(value).last().unwrap_or(value);
		let branches = branches_of(bare);
		if branches.is_empty() {
			return !self.is_untyped(bare) && !self.is_present_at(bare, proof);
		}
		branches.into_iter().any(|branch| self.hides_empty(branch, proof))
	}

	pub(super) fn is_incomplete(&mut self, cast: N, literal: N) -> bool {
		let (wanted, given) = (self.type_at(cast), self.type_at(literal));
		self.checker.get_properties_of_type(wanted).iter().any(|property| {
			!property.flags().intersects(SymbolFlags::Optional)
				&& self.checker.get_property_of_type(given, property.name()).is_none()
		})
	}

	pub fn types_let_go(&mut self, value: N) -> &'static [Key] {
		let checked = Some(value).filter(|&value| is(value, Kind::SatisfiesExpression));
		let Some(named) = checked.and_then(|value| value.type_node()) else { return &[] };
		if self.expected_at(value).is_some_and(is_unknown) { self.types_named_at(named) } else { &[] }
	}

	pub fn is_invented(&mut self, call: N) -> bool {
		let declaration = self.signature_of(call).declaration();
		picks_any_name(call)
			|| declaration.is_some_and(|declaration| invents_its_result(declaration) || reads_a_form(call, declaration))
	}
}
