use tsrs_ast::Kind;

use crate::syntax::*;

pub fn is_never_set(field: N) -> bool {
	let is_set_in = |class: N| {
		let constructors = class.members().iter().filter(|&&member| is(member, Kind::Constructor));
		constructors.copied().any(|constructor| {
			contains(constructor, &|node| {
				is(node, Kind::BinaryExpression) && {
					let binary = node.as_binary_expression();
					is(binary.operator_token, Kind::EqualsToken)
						&& is_property_access(binary.left)
						&& is(callee_of(binary.left), Kind::ThisKeyword)
						&& callee_name(binary.left) == name_of(field)
				}
			})
		})
	};
	is(field, Kind::PropertyDeclaration)
		&& !is_decorated(field)
		&& field.initializer().is_none()
		&& field.parent().is_some_and(|class| !is_set_in(class))
}

const DECORATORS_FILLED_LATER: [&str; 12] = [
	"Input",
	"Prop",
	"attr",
	"property",
	"BelongsTo",
	"BelongsToMany",
	"HasMany",
	"HasOne",
	"ManyToMany",
	"ManyToOne",
	"OneToMany",
	"OneToOne",
];

pub(super) fn is_filled_later(field: N) -> bool {
	let decorators = children(field).into_iter().filter(|&part| is(part, Kind::Decorator));
	let made = decorators.filter_map(|decorator| decorator.expression());
	let mut names = made.map(|made| callee_name(if is_call(made) { callee_of(made) } else { made }));
	is(field, Kind::PropertyDeclaration) && names.any(|name| DECORATORS_FILLED_LATER.contains(&name))
}

fn is_set_before(variable: N, reader: N) -> bool {
	let block = variable.parent().and_then(|list| list.parent()).and_then(|statement| statement.parent());
	let before =
		block.into_iter().flat_map(children).take_while(|statement| end_of(*statement) <= offset(reader.pos()));
	let is_set = |statement: N| {
		let set = statement.expression().filter(|&set| is(set, Kind::BinaryExpression));
		set.is_some_and(|set| {
			let set = set.as_binary_expression();
			is(set.operator_token, Kind::EqualsToken) && text_of(Some(set.left)) == name_of(variable)
		})
	};
	before.filter(|&statement| is(statement, Kind::ExpressionStatement)).any(is_set)
}

pub(super) fn is_read_early(variable: N, name: N) -> bool {
	let is_unset = variable.initializer().is_none()
		&& variable.parent().and_then(|list| list.parent()).is_some_and(|around| is(around, Kind::VariableStatement));
	let own = ancestors(variable).find(|&around| is_function(around));
	let between = ancestors(name).filter(|&around| is_function(around)).take_while(|&around| Some(around) != own);
	is_unset && between.last().is_some_and(|reader| !is_set_before(variable, reader))
}

pub fn is_only_claimed(declaration: N) -> bool {
	let is_described = match declaration.kind() {
		Kind::VariableDeclaration => is_ambient(declaration),
		Kind::PropertyDeclaration => has_modifier(declaration, Kind::DeclareKeyword),
		_ => false,
	};
	if is_described {
		return true;
	}
	let mark = match declaration.kind() {
		Kind::VariableDeclaration => declaration.as_variable_declaration().exclamation_token(),
		Kind::PropertyDeclaration => declaration.postfix_token(),
		_ => None,
	};
	mark.is_some_and(|mark| is(mark, Kind::ExclamationToken))
}
