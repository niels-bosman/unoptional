use tsrs_ast::{self as ast, FunctionFlags, Kind, get_function_flags};

use crate::facts::Set;
use crate::syntax::*;

pub const EVERYTHING: &str = "*";

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Lead {
	Name(&'static str),
	Member(&'static str, &'static str),
	Module(&'static str, &'static str),
	Statement(u32),
}

#[derive(Default)]
pub struct Statement {
	pub shown: Set<Lead>,
	pub whole: Set<Lead>,
	pub changed: Set<&'static str>,
	pub steers: bool,
	pub is_augmentation: bool,
}

#[derive(Default)]
struct Ending {
	gives_values: bool,
	gives_nothing: bool,
	depends_on_types: bool,
}

fn is_any_function(node: N) -> bool {
	is_function(node) || is(node, Kind::GetAccessor)
}

fn runs_at_once(node: N) -> bool {
	is(node, Kind::ClassStaticBlockDeclaration)
		|| (ast::get_immediately_invoked_function_expression(node).is_some()
			&& !get_function_flags(Some(node)).intersects(FunctionFlags::AsyncGenerator))
}

fn is_followed_by_more(call: N) -> bool {
	let is_comma =
		|node: N| is(node, Kind::BinaryExpression) && is(node.as_binary_expression().operator_token, Kind::CommaToken);
	is_call(call) && call.parent().is_some_and(is_comma)
}

fn can_stop(call: N) -> bool {
	let is_statement = call.parent().is_some_and(|parent| is(parent, Kind::ExpressionStatement));
	is_call(call) && is_statement && ast::is_dotted_name(callee_of(call))
}

fn has_plain_type(value: N) -> bool {
	match value.kind() {
		Kind::ParenthesizedExpression => value.expression().is_some_and(has_plain_type),
		Kind::JsxFragment => {
			children(value).into_iter().all(|child| !is(child, Kind::JsxExpression) && has_plain_type(child))
		}
		Kind::JsxElement
		| Kind::JsxSelfClosingElement
		| Kind::JsxOpeningFragment
		| Kind::JsxClosingFragment
		| Kind::JsxText
		| Kind::NullKeyword
		| Kind::TrueKeyword
		| Kind::FalseKeyword
		| Kind::StringLiteral
		| Kind::NumericLiteral
		| Kind::NoSubstitutionTemplateLiteral => true,
		_ => false,
	}
}

impl Ending {
	fn has_only_plain_values(&mut self, node: N) -> bool {
		self.depends_on_types |= can_stop(node) || is(node, Kind::SwitchStatement);
		if is(node, Kind::ReturnStatement) {
			let value = node.expression();
			self.gives_values |= value.is_some();
			self.gives_nothing |= value.is_none();
			return value.is_none_or(has_plain_type);
		}
		is_any_function(node) || !node.for_each_child(&mut |child| !self.has_only_plain_values(child))
	}
}

fn can_give_never(function: N) -> bool {
	matches!(function.kind(), Kind::ArrowFunction | Kind::FunctionExpression)
		|| function.parent().is_some_and(|parent| is(parent, Kind::ObjectLiteralExpression))
}

fn keeps_its_body_apart(function: N) -> bool {
	if is(function, Kind::Constructor) {
		return function.parent().is_some_and(has_typed_fields);
	}
	let Some(body) = function.body().filter(|_| function.type_node().is_none()) else { return true };
	if is(function, Kind::SetAccessor) || !is(body, Kind::Block) {
		return is(function, Kind::SetAccessor) || has_plain_type(body);
	}
	let mut ending = Ending::default();
	let is_generator = get_function_flags(Some(function)).intersects(FunctionFlags::Generator);
	if is_generator || body.for_each_child(&mut |child| !ending.has_only_plain_values(child)) {
		return false;
	}
	let stops = |last: &N| matches!(last.kind(), Kind::ReturnStatement | Kind::ThrowStatement);
	ending.gives_nothing
		|| (!ending.gives_values && !can_give_never(function))
		|| !ending.depends_on_types
		|| (ending.gives_values && body.statements().last().is_some_and(stops))
}

fn part_kept_apart(node: N) -> Option<N> {
	match node.kind() {
		_ if is_any_function(node) => node.body().filter(|_| keeps_its_body_apart(node)),
		Kind::PropertyDeclaration | Kind::Parameter if node.type_node().is_some() => node.initializer(),
		_ => None,
	}
}

fn is_member(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::EnumMember
			| Kind::GetAccessor
			| Kind::JsxAttribute
			| Kind::MethodDeclaration
			| Kind::MethodSignature
			| Kind::PropertyAssignment
			| Kind::PropertyDeclaration
			| Kind::PropertySignature
			| Kind::SetAccessor
	)
}

fn names_a_member(name: N) -> bool {
	is_only_a_name(name) || name.parent().is_some_and(|parent| is_member(parent) && parent.name() == Some(name))
}

fn lead_at(node: N) -> Option<Lead> {
	if is(node, Kind::Identifier) {
		if names_a_member(node) {
			return None;
		}
		let taken = node.parent().and_then(|parent| match parent.kind() {
			Kind::PropertyAccessExpression if parent.expression() == Some(node) => parent.name(),
			Kind::QualifiedName => Some(parent.as_qualified_name().right),
			_ => None,
		});
		return Some(taken.map_or(Lead::Name(node.text()), |member| Lead::Member(node.text(), member.text())));
	}
	let specifier = if is(node, Kind::ExternalModuleReference) { node.expression() } else { loaded_specifier(node) };
	let specifier = specifier.filter(|&specifier| is(specifier, Kind::StringLiteral))?;
	Some(Lead::Module(specifier.text(), EVERYTHING))
}

impl Statement {
	fn read(&mut self, node: N, is_shown: bool) {
		let is_shown = is_shown && !matches!(node.kind(), Kind::JsxElement | Kind::JsxSelfClosingElement);
		if let Some(lead) = lead_at(node) {
			self.whole.insert(lead);
			if is_shown {
				self.shown.insert(lead);
			}
		}
		if ast::is_assignment_expression(node, false) {
			walk(node.as_binary_expression().left, &mut |part| {
				self.changed.extend(is(part, Kind::Identifier).then(|| part.text()));
			});
		}
		self.steers |= is_followed_by_more(node) || runs_at_once(node);
		let apart = part_kept_apart(node);
		node.for_each_child(&mut |child| {
			self.read(child, is_shown && Some(child) != apart);
			false
		});
	}

	pub fn of(node: N, is_declaration: bool) -> Statement {
		let mut statement = Statement { steers: !is_declaration, ..Statement::default() };
		statement.read(node, true);
		statement
	}
}
