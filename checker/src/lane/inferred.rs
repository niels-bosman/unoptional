use tsrs_ast::Kind;

use super::{Lane, T};
use crate::facts::{Key, Set};
use crate::syntax::*;

pub(super) fn mentions(root: N, name: &str) -> bool {
	let is_only_part =
		is(root, Kind::TypeReference) && last_name_of(root.as_type_reference_node().type_name).contains("Partial");
	!is_only_part
		&& ((is(root, Kind::Identifier) && root.text() == name)
			|| root.for_each_child(&mut |child| mentions(child, name)))
}

fn is_asked_for(written: N, name: &str) -> bool {
	match written.kind() {
		Kind::FunctionType => written.type_node().is_some_and(|result| mentions(result, name)),
		_ => mentions(written, name),
	}
}

fn is_taken_by_result(result: N, name: &str) -> bool {
	is(result, Kind::FunctionType)
		&& result
			.parameters()
			.iter()
			.filter_map(|parameter| parameter.type_node())
			.any(|written| is_asked_for(written, name))
}

fn parameters_that_prove(declaration: N, call: N, is_chosen: bool) -> &'static [N] {
	let (parameters, arguments) = (declaration.parameters(), call.arguments());
	let is_spread = arguments.iter().any(|&argument| is(argument, Kind::SpreadElement));
	if !is_chosen || is_spread { parameters } else { &parameters[..arguments.len().min(parameters.len())] }
}

pub(super) fn invents_its_result(declaration: N, call: N) -> bool {
	let Some(function) = declaration.function_like_data() else { return false };
	let Some(names) = function.type_parameters.get() else { return false };
	let (given, others): (Vec<_>, Vec<_>) = names.nodes().iter().enumerate().partition(|&(at, &generic)| {
		let falls_back = generic.as_type_parameter_declaration().default_type.is_some();
		let is_chosen = at < call.type_arguments().len() || !falls_back;
		let name = name_of(generic);
		parameters_that_prove(declaration, call, is_chosen).iter().any(|&parameter| mentions(parameter, name))
	});
	others.into_iter().any(|(_, &generic)| {
		let limit = generic.as_type_parameter_declaration().constraint;
		let is_derived = limit.is_some_and(|limit| given.iter().any(|&(_, &given)| mentions(limit, name_of(given))));
		let name = name_of(generic);
		!is_derived
			&& declaration.type_node().is_none_or(|result| mentions(result, name) && !is_taken_by_result(result, name))
	})
}

pub(super) fn hands_on_what_it_gets(declaration: N, given: &[usize]) -> bool {
	let names = declaration.function_like_data().and_then(|function| function.type_parameters.get());
	let taken = given.iter().filter_map(|&at| declaration.parameters().get(at)?.type_node());
	let taken: Vec<N> = taken.collect();
	names.is_some_and(|names| {
		names.nodes().iter().map(|&parameter| name_of(parameter)).any(|name| {
			taken.iter().any(|&taken| mentions(taken, name))
				&& declaration.type_node().is_none_or(|result| mentions(result, name))
		})
	})
}

fn invents_what_it_passes(declaration: N, at: usize) -> bool {
	let names = declaration.function_like_data().and_then(|function| function.type_parameters.get());
	let parameters = declaration.parameters();
	let callback = parameters.get(at).and_then(|parameter| parameter.type_node());
	let callback = callback.filter(|&callback| is(callback, Kind::FunctionType));
	let Some((names, callback)) = names.zip(callback) else { return false };
	let is_among = |parameters: &[N], name: &str| parameters.iter().any(|&parameter| mentions(parameter, name));
	names.nodes().iter().map(|&parameter| name_of(parameter)).any(|name| {
		is_among(callback.parameters(), name)
			&& !is_among(&parameters[..at], name)
			&& !is_among(&parameters[at + 1..], name)
			&& declaration.type_node().is_some_and(|result| !mentions(result, name))
	})
}

impl Lane {
	pub(super) fn is_given_something_invented(&mut self, node: N) -> bool {
		let Some(call) = node.parent().filter(|&call| is_call(call)) else { return false };
		let Some(at) = call.arguments().iter().position(|&argument| argument == node) else { return false };
		let declaration = self.declaration_called(call);
		declaration.is_some_and(|declaration| invents_what_it_passes(declaration, at))
	}

	pub fn types_invented_by(&mut self, call: N, target: N, wanted: &Set<Key>) -> &'static [Key] {
		let declaration = self.declaration_called(call);
		if declaration.is_some_and(|declaration| invents_its_result(declaration, call)) {
			self.types_expected_at(target, wanted)
		} else {
			&[]
		}
	}

	pub fn types_made_up_by(&mut self, base: N) -> &'static [Key] {
		let made = Some(base).filter(|&base| is(base, Kind::ExpressionWithTypeArguments));
		let Some(call) = made.and_then(|base| base.expression()).filter(|&call| is_call(call)) else { return &[] };
		let declaration = self.declaration_called(call);
		if declaration.is_some_and(|declaration| invents_its_result(declaration, call)) {
			self.types_named_at(base)
		} else {
			&[]
		}
	}

	pub fn types_of_methods(&mut self, literal: N) -> Vec<Key> {
		let mut found = Vec::new();
		let methods = literal.properties().iter().filter(|&&member| is(member, Kind::MethodDeclaration));
		for &method in methods {
			let Some(expected) = self.expected_at(literal) else { break };
			let wanted = self.checker.get_property_of_type(expected, name_of(method));
			if let Some((own, wanted)) = method.symbol().zip(wanted) {
				let (own, wanted) = (self.checker.get_type_of_symbol(own), self.checker.get_type_of_symbol(wanted));
				self.types_between(own, wanted, &mut found);
			}
		}
		found
	}

	pub fn types_inherited_unchecked(&mut self, class: N, base: N) -> Vec<Key> {
		let mut found = Vec::new();
		let expected = self.type_at(base);
		for member in class
			.members()
			.iter()
			.copied()
			.filter(|&member| is(member, Kind::MethodDeclaration) || member.type_node().is_none())
		{
			let Some(actual) = member.symbol() else { continue };
			let Some(wanted) = self.checker.get_property_of_type(expected, name_of(member)) else { continue };
			let (actual, wanted) = (self.checker.get_type_of_symbol(actual), self.checker.get_type_of_symbol(wanted));
			self.types_between(actual, wanted, &mut found);
		}
		found
	}

	pub fn types_spread_unchecked(&mut self, value: N) -> Vec<Key> {
		let mut found = Vec::new();
		let call = value.parent().filter(|&call| is(value, Kind::SpreadElement) && is_call_or_new(call));
		let Some((call, spread)) = call.and_then(|call| Some((call, value.expression()?))) else { return found };
		let given = self.type_at(spread);
		if self.is_unchecked(given) {
			let signature = self.signature_of(call);
			let first = call.arguments().iter().position(|&argument| argument == value).unwrap_or(0);
			for at in first..signature.parameters().len() {
				let taken = self.checker.get_type_at_position_exported(signature, at);
				found.extend(self.workspace_types_in(taken));
			}
		}
		found
	}

	pub fn types_overwritten_unchecked(&mut self, target: N, value: N) -> Vec<Key> {
		let given = self.type_at(value);
		let mut found = Vec::new();
		if self.is_unchecked(given) {
			walk(target, &mut |part| {
				if is(part, Kind::Identifier) {
					found.extend(self.types_named_at(part));
				}
			});
		}
		found
	}

	pub fn types_merged_unchecked(&mut self, target: N, value: N) -> Vec<Key> {
		let given = self.type_at(value);
		if !self.is_unchecked(given) {
			return Vec::new();
		}
		let t = self.type_at(target);
		let properties = self.checker.get_properties_of_type(t);
		let types: Vec<T> = properties.iter().map(|&property| self.checker.get_type_of_symbol(property)).collect();
		types.into_iter().flat_map(|t| self.workspace_types_in(t)).copied().collect()
	}
}
