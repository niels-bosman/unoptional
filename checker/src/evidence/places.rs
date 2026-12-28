use tsrs_ast::{self as ast, Kind};

use super::claimed::{is_only_a_spare, is_only_peeked_at};
use super::containers::{checks_what_it_gets, keeps_what_it_gets, loads_with_own_function, only_holds_values};
use super::survey::Survey;
use crate::facts::{Key, Set};
use crate::syntax::*;

pub enum Place {
	Checked,
	Unchecked,
	Argument(Key),
	Field(N),
	Guard(N),
}

enum Step {
	Arrived(Place),
	FurtherOut,
}

const CHECKED: Option<Step> = Some(Step::Arrived(Place::Checked));

const UNCHECKED: Option<Step> = Some(Step::Arrived(Place::Unchecked));

const FURTHER_OUT: Option<Step> = Some(Step::FurtherOut);

struct Context<'a> {
	is_query: bool,
	survey: &'a Survey,
	own_type_names: &'a Set<&'static str>,
}

fn argument_of(receiver: Key) -> Option<Step> {
	Some(Step::Arrived(Place::Argument(receiver)))
}

fn generic_name(node: N) -> &'static str {
	match node.kind() {
		Kind::TypeReference => last_name_of(node.as_type_reference_node().type_name),
		Kind::ExpressionWithTypeArguments => node.expression().map_or("", last_name_of),
		_ => "",
	}
}

impl Context<'_> {
	fn out_of_type(&self, parent: N, child: N) -> Option<Step> {
		match parent.kind() {
			Kind::InterfaceDeclaration | Kind::TypeAliasDeclaration => {
				if is_made_by_mapper(name_of(parent)) {
					argument_of(Key::component(self.survey.id))
				} else {
					CHECKED
				}
			}
			Kind::TypeReference | Kind::ImportType | Kind::ExpressionWithTypeArguments => {
				let name = generic_name(parent);
				let is_known = self.is_query || only_holds_values(name) || self.own_type_names.contains(name);
				if argument_types(parent).contains(&child) && !is_known { UNCHECKED } else { FURTHER_OUT }
			}
			Kind::HeritageClause => {
				if parent.parent().is_some_and(|owner| is(owner, Kind::InterfaceDeclaration)) {
					return FURTHER_OUT;
				}
				if parent.as_heritage_clause().token == Kind::ImplementsKeyword { CHECKED } else { UNCHECKED }
			}
			Kind::TypeParameter => {
				let is_default = parent.as_type_parameter_declaration().default_type == Some(child);
				if !is_default {
					FURTHER_OUT
				} else if is_only_a_spare(parent) {
					CHECKED
				} else {
					UNCHECKED
				}
			}
			Kind::TypePredicate => Some(Step::Arrived(Place::Guard(parent))),
			_ => None,
		}
	}

	fn out_of_declaration(&self, parent: N, child: N) -> Option<Step> {
		if is(parent, Kind::Parameter) {
			return match parent.parent().filter(|&function| is_function(function)) {
				Some(_) if is_filled_by_framework(parent) => UNCHECKED,
				Some(function) => argument_of(self.survey.key(function)),
				None => FURTHER_OUT,
			};
		}
		if is_function(parent) {
			if parent.body().is_none() {
				return UNCHECKED;
			}
			return if is(child, Kind::TypeParameter) { argument_of(self.survey.key(parent)) } else { CHECKED };
		}
		match parent.kind() {
			Kind::VariableDeclaration => match parent.initializer().filter(|&value| is_function(value)) {
				Some(function) => argument_of(self.survey.key(function)),
				None => CHECKED,
			},
			Kind::PropertyDeclaration => {
				let is_unchecked =
					is_decorated(parent) || parent.postfix_token().is_some_and(|mark| is(mark, Kind::ExclamationToken));
				if is_unchecked { UNCHECKED } else { Some(Step::Arrived(Place::Field(parent))) }
			}
			Kind::GetAccessor => CHECKED,
			_ => None,
		}
	}

	fn out_of_call(&self, call: N) -> Option<Step> {
		if is_styled(call) {
			return argument_of(self.survey.key(call));
		}
		let callee = callee_name(callee_of(call));
		if callee == "defineProps" {
			return argument_of(Key::component(self.survey.id));
		}
		let first = call.arguments().first().filter(|&&first| is_function(first));
		if let Some(&function) = first.filter(|_| matches!(callee, "forwardRef" | "memo")) {
			return argument_of(self.survey.key(function));
		}
		let is_checked = keeps_what_it_gets(call) || checks_what_it_gets(call) || loads_with_own_function(call);
		if is_checked { CHECKED } else { UNCHECKED }
	}

	fn out_of_expression(&self, parent: N) -> Option<Step> {
		match parent.kind() {
			Kind::AsExpression | Kind::TypeAssertionExpression => {
				let is_empty = parent
					.expression()
					.zip(parent.type_node())
					.is_some_and(|(value, annotation)| is_empty_value(value, annotation));
				if is_empty || is_only_peeked_at(parent) { CHECKED } else { UNCHECKED }
			}
			Kind::CallExpression | Kind::NewExpression => self.out_of_call(parent),
			Kind::SatisfiesExpression => CHECKED,
			Kind::TaggedTemplateExpression if is_styled(parent) => argument_of(self.survey.key(parent)),
			_ => None,
		}
	}
}

fn is_empty_value(value: N, annotation: N) -> bool {
	match value.kind() {
		Kind::ArrayLiteralExpression => value.elements().is_empty() && is(annotation, Kind::ArrayType),
		Kind::ObjectLiteralExpression => {
			value.properties().is_empty() && is(annotation, Kind::TypeReference) && generic_name(annotation) == "Record"
		}
		Kind::NullKeyword => true,
		Kind::Identifier => value.text() == "undefined",
		_ => false,
	}
}

fn is_part_of_type(node: N) -> bool {
	ast::is_type_node(node)
		|| matches!(
			node.kind(),
			Kind::QualifiedName
				| Kind::NamedTupleMember
				| Kind::PropertySignature
				| Kind::MethodSignature
				| Kind::IndexSignature
				| Kind::CallSignature
				| Kind::ConstructSignature
		)
}

pub fn place_of(mention: N, survey: &Survey, own_type_names: &Set<&'static str>) -> Place {
	let context = Context { is_query: is(mention, Kind::TypeQuery), survey, own_type_names };
	let mut child = mention;
	while let Some(parent) = child.parent() {
		let step = context
			.out_of_type(parent, child)
			.or_else(|| context.out_of_declaration(parent, child))
			.or_else(|| context.out_of_expression(parent))
			.unwrap_or(if is_part_of_type(parent) { Step::FurtherOut } else { Step::Arrived(Place::Unchecked) });
		match step {
			Step::Arrived(place) => return place,
			Step::FurtherOut => child = parent,
		}
	}
	Place::Unchecked
}
