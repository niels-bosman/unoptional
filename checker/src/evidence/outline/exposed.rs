use tsrs_ast::Kind;

use super::Import;
use super::builder::Builder;
use super::signature::has_typed_fields;
use crate::evidence::names::{EVERYTHING, Name};
use crate::facts::Set;
use crate::syntax::*;

fn is_jsx(node: N) -> bool {
	matches!(node.kind(), Kind::JsxElement | Kind::JsxFragment | Kind::JsxSelfClosingElement)
}

fn has_fixed_type(value: N) -> bool {
	match value.kind() {
		Kind::ParenthesizedExpression => value.expression().is_some_and(has_fixed_type),
		Kind::ConditionalExpression => {
			let conditional = value.as_conditional_expression();
			has_fixed_type(conditional.when_true) && has_fixed_type(conditional.when_false)
		}
		Kind::NullKeyword
		| Kind::TrueKeyword
		| Kind::FalseKeyword
		| Kind::StringLiteral
		| Kind::NumericLiteral
		| Kind::TemplateExpression
		| Kind::NoSubstitutionTemplateLiteral => true,
		_ => is_jsx(value),
	}
}

fn returns_only_fixed_types(node: N) -> bool {
	if matches!(node.kind(), Kind::ReturnStatement | Kind::YieldExpression)
		&& !node.expression().is_none_or(has_fixed_type)
	{
		return false;
	}
	is_function(node) || !node.for_each_child(&mut |child| !returns_only_fixed_types(child))
}

pub(super) fn hides_its_body(function: N) -> bool {
	if is(function, Kind::Constructor) {
		return function.parent().is_some_and(has_typed_fields);
	}
	let annotation = function.function_like_data().and_then(|data| data.type_.get());
	let Some(body) = function.body().filter(|_| annotation.is_none() && !is(function, Kind::SetAccessor)) else {
		return true;
	};
	if is(body, Kind::Block) { returns_only_fixed_types(body) } else { has_fixed_type(body) }
}

fn ignores_signature(name: N) -> bool {
	let mention = access_of(name).unwrap_or(name);
	mention.parent().is_some_and(|parent| {
		is(parent, Kind::TypeReference)
			|| (is_call_or_new(parent) && callee_of(parent) == mention)
			|| (parent.name() == Some(mention) && !is(parent, Kind::ShorthandPropertyAssignment))
	})
}

impl Builder<'_> {
	fn expose(&mut self, node: N, names: &mut Set<Name>) {
		if is_jsx(node) || is(node, Kind::Decorator) || self.apart.contains(&node) {
			return;
		}
		if let Some(&candidate) = self.candidates.get(&node) {
			names.insert(Name::Candidate(candidate));
		}
		if matches!(node.kind(), Kind::Identifier | Kind::PrivateIdentifier) {
			if !is_only_a_name(node) || self.private_names.contains(node.text()) {
				names.insert(if ignores_signature(node) {
					Name::Text(node.text())
				} else {
					Name::Signature(node.text())
				});
			}
			return;
		}
		if is_function(node) && hides_its_body(node) {
			let body = node.body();
			node.for_each_child(&mut |child| {
				if Some(child) != body {
					self.expose(child, names);
				}
				false
			});
			return;
		}
		if is(node, Kind::VariableDeclaration)
			&& let Some(annotation) = node.type_node()
		{
			return self.expose(annotation, names);
		}
		if let Some(specifier) = loaded_specifier(node) {
			let local = Name::Import(specifier.text());
			self.imports.push(Import { local, imported: EVERYTHING, specifier });
			names.insert(local);
		}
		node.for_each_child(&mut |child| {
			self.expose(child, names);
			false
		});
	}

	pub(super) fn names_exposed_by(&mut self, node: N) -> Set<Name> {
		let mut names = Set::default();
		self.expose(node, &mut names);
		names
	}
}
