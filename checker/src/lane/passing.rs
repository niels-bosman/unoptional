use tsrs_ast::Kind;

use super::inferred::mentions;
use super::origins::returned_by;
use super::{About, Lane};
use crate::syntax::*;

const SAME_VALUE: [&str; 6] = ["Awaited", "NoInfer", "Promise", "PromiseLike", "Readonly", "SetStateAction"];

#[derive(Clone, Copy, Default)]
struct Depth {
	is_itself: bool,
	is_inside: bool,
}

impl Depth {
	fn is_asked(self, about: About) -> bool {
		self.is_itself || (self.is_inside && about == About::Items)
	}

	fn with(self, other: Depth) -> Depth {
		Depth { is_itself: self.is_itself || other.is_itself, is_inside: self.is_inside || other.is_inside }
	}
}

fn depth_in(written: N, name: &str) -> Depth {
	let among = |parts: &[N]| parts.iter().map(|&part| depth_in(part, name)).fold(Depth::default(), Depth::with);
	match written.kind() {
		Kind::ThisType => Depth { is_itself: true, is_inside: false },
		_ if !mentions(written, name) => Depth::default(),
		Kind::TypeReference => {
			let own = last_name_of(written.as_type_reference_node().type_name);
			match own {
				_ if own == name => Depth { is_itself: true, is_inside: false },
				_ if SAME_VALUE.contains(&own) => among(written.type_arguments()),
				_ => Depth { is_itself: false, is_inside: true },
			}
		}
		Kind::UnionType | Kind::IntersectionType | Kind::ParenthesizedType | Kind::TupleType | Kind::OptionalType => {
			among(&children(written))
		}
		Kind::FunctionType => written.type_node().map_or(Depth::default(), |result| depth_in(result, name)),
		Kind::MappedType => Depth { is_itself: true, is_inside: false },
		Kind::TypePredicate => Depth::default(),
		_ => Depth { is_itself: false, is_inside: true },
	}
}

fn type_parameters_of(declaration: N) -> Vec<&'static str> {
	children(declaration).into_iter().filter(|&child| is(child, Kind::TypeParameter)).map(name_of).collect()
}

fn keeps_only_given(call: N, declaration: N) -> bool {
	callee_name(callee_of(call)) == "filter"
		&& (!type_parameters_of(declaration).is_empty()
			|| call.arguments().first().is_some_and(|&check| text_of(Some(check)) == "Boolean"))
}

fn takes_a_function(written: N) -> bool {
	match written.kind() {
		Kind::FunctionType => true,
		Kind::UnionType | Kind::ParenthesizedType => children(written).into_iter().any(takes_a_function),
		_ => false,
	}
}

impl Lane {
	fn function_named(&mut self, name: N) -> Option<N> {
		let only = self.value_at(name)?;
		let function = if is(only.node, Kind::VariableDeclaration) { only.node.initializer()? } else { only.node };
		is_function(function).then_some(function)
	}

	pub(super) fn values_given(&mut self, argument: N) -> Vec<N> {
		match argument.kind() {
			_ if is_function(argument) => returned_by(argument),
			Kind::Identifier => self.function_named(argument).map_or_else(|| vec![argument], returned_by),
			_ => vec![argument],
		}
	}

	fn declared_by_library(&mut self, call: N) -> Option<(N, N)> {
		let declaration = self.declaration_called(call)?;
		self.definition_of(declaration).is_none().then_some(declaration).zip(declaration.type_node())
	}

	fn given_for(&mut self, call: N, names: &[&'static str], result: N, about: About) -> Vec<(N, About)> {
		let mut found = Vec::new();
		let Some(declaration) = self.declaration_called(call) else { return found };
		for name in names {
			let in_result = depth_in(result, name);
			if !in_result.is_asked(about) {
				continue;
			}
			let taken = declaration.parameters().iter().filter(|&&parameter| name_of(parameter) != "this");
			for (&argument, parameter) in call.arguments().iter().zip(taken) {
				let Some(written) = parameter.type_node() else { continue };
				let given = depth_in(written, name);
				let values = if takes_a_function(written) { self.values_given(argument) } else { vec![argument] };
				if given.is_inside {
					found.extend(values.iter().map(|&value| (value, About::Items)));
				}
				if given.is_itself {
					let level = if in_result.is_itself { about } else { About::Value };
					found.extend(values.iter().map(|&value| (value, level)));
				}
			}
		}
		found
	}

	pub(super) fn handed_on(&mut self, call: N, about: About, place: Option<usize>) -> Vec<(N, About)> {
		let Some((declaration, result)) = self.declared_by_library(call) else { return Vec::new() };
		let result = place.filter(|_| is(result, Kind::TupleType)).and_then(|at| children(result).get(at).copied());
		let result = result.or(declaration.type_node()).unwrap_or(declaration);
		self.given_for(call, &type_parameters_of(declaration), result, about)
	}

	fn taken_from_receiver(&mut self, call: N, about: About) -> Vec<(N, About)> {
		let callee = callee_of(call);
		if !is_call(call) || !is_property_access(callee) {
			return Vec::new();
		}
		let Some((declaration, result)) = self.declared_by_library(call) else { return Vec::new() };
		if keeps_only_given(call, declaration) {
			return vec![(callee_of(callee), About::Holder)];
		}
		if let ("fill", &[value]) = (callee_name(callee), call.arguments()) {
			return vec![(value, About::Value)];
		}
		let names = declaration.parent().map_or(Vec::new(), type_parameters_of);
		let mut found = self.given_for(call, &names, result, about);
		let is_made_by_callback = call.arguments().iter().any(|&argument| is_function(argument)) && !found.is_empty();
		if !is_made_by_callback && names.iter().any(|name| depth_in(result, name).is_asked(about)) {
			found.push((callee_of(callee), About::Items));
		}
		found
	}

	pub(super) fn is_kept_by_library(&mut self, access: N) -> bool {
		let Some(symbol) = access.name().and_then(|name| self.symbol_at(name)) else { return false };
		let Some(declaration) = symbol.declarations().first().copied() else { return false };
		let names = declaration.parent().map_or(Vec::new(), type_parameters_of);
		let is_field =
			matches!(declaration.kind(), Kind::PropertySignature | Kind::PropertyDeclaration | Kind::GetAccessor);
		let written = declaration.type_node().filter(|_| is_field && self.definition_of(declaration).is_none());
		written.is_some_and(|written| names.iter().any(|name| depth_in(written, name).is_itself))
	}

	pub(super) fn is_taken_from_holder(&mut self, access: N) -> bool {
		let property = if is(access, Kind::BindingElement) {
			self.property_taken(access)
		} else {
			access.name().and_then(|name| self.symbol_at(name))
		};
		let declaration = property.and_then(|property| property.declarations().first().copied());
		let Some(declaration) = declaration else { return true };
		let names = declaration.parent().map_or(Vec::new(), type_parameters_of);
		self.definition_of(declaration).is_some()
			|| declaration.type_node().is_none_or(|written| names.iter().any(|name| mentions(written, name)))
	}

	pub(super) fn passed_by_library(&mut self, call: N, about: About) -> Vec<(N, About)> {
		let found = self.handed_on(call, about, None);
		if found.is_empty() { self.taken_from_receiver(call, about) } else { found }
	}
}
