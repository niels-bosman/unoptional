use tsrs_ast::{Kind, NodeFlags};

use super::escapes::{is_handed_out, root_of};
use super::scene::Scene;
use crate::facts::Key;
use crate::syntax::*;

#[derive(Clone)]
pub struct Receiver {
	pub key: Key,
	pub name: &'static str,
	pub root: Option<&'static str>,
	pub owner: &'static str,
	pub is_traceable: bool,
	pub is_component: bool,
	pub is_member: bool,
}

impl Receiver {
	pub fn of_component(key: Key, name: &'static str) -> Receiver {
		Receiver { key, name, root: None, owner: "", is_traceable: false, is_component: true, is_member: false }
	}
}

pub struct DeclaredReceiver {
	pub receiver: Receiver,
	pub declaration: Option<Key>,
	pub is_exported: bool,
	pub is_leaked: bool,
	pub is_handed_out: bool,
}

#[derive(Default)]
struct Host {
	name: &'static str,
	declaration: Option<N>,
	statement: Option<N>,
	is_traceable: bool,
	is_leaked: bool,
}

pub fn is_class_like(node: N) -> bool {
	matches!(node.kind(), Kind::ClassDeclaration | Kind::ClassExpression)
}

fn creates_itself(owner: N) -> bool {
	contains(owner, &|node| is(node, Kind::NewExpression) && is(callee_of(node), Kind::ThisKeyword))
}

fn creates_its_kind(base: N) -> bool {
	is(base, Kind::ExpressionWithTypeArguments)
		&& base.expression().is_some_and(|base| matches!(callee_name(base), "Promise" | "Array"))
}

fn is_overloaded(function: N) -> bool {
	let name = name_of(function);
	let siblings = function.parent().map(children).unwrap_or_default();
	let alike = siblings.iter().filter(|sibling| sibling.kind() == function.kind() && name_of(**sibling) == name);
	function.body().is_none() || alike.count() > 1
}

fn host_of_constructor(function: N) -> Host {
	let owner = function.parent().expect("a constructor has a class");
	let name = name_of(owner);
	let is_leaked = is_decorated(owner) || name.is_empty() || bases_of(owner).any(creates_its_kind);
	Host {
		name,
		declaration: Some(owner),
		statement: Some(owner),
		is_traceable: !is_leaked && !creates_itself(owner),
		is_leaked,
	}
}

fn host_of_field(field: N) -> Host {
	let is_leaked = is_decorated(field) || field.parent().is_some_and(is_decorated);
	Host { name: name_of(field), declaration: Some(field), statement: None, is_traceable: !is_leaked, is_leaked }
}

fn host_of_method(function: N) -> Host {
	let owner = function.parent().expect("a method has an owner");
	let name = name_of(function);
	if !is_class_like(owner) {
		return Host { name, ..Host::default() };
	}
	let is_private = is_hidden(function);
	let is_kept_inside = is_private || has_modifier(function, Kind::ProtectedKeyword);
	let has_heritage = owner.class_like_data().is_some_and(|class| class.heritage_clauses.get().is_some());
	let is_leaked = is_decorated(owner) || (has_heritage && !is_private);
	Host {
		name,
		declaration: Some(function),
		statement: None,
		is_traceable: is_kept_inside && is(function, Kind::MethodDeclaration) && !is_leaked,
		is_leaked,
	}
}

fn holds_the_function(variable: N, function: N) -> bool {
	let around = function.parent().filter(|&parent| is_call(parent) && returns_its_function(callee_of(parent)));
	variable.initializer() == Some(around.unwrap_or(function))
}

fn host_of_value(function: N) -> Host {
	let Some(variable) = variable_holding(function) else {
		let parent = function.parent().expect("a function has a parent");
		if is(parent, Kind::PropertyDeclaration) && is_hidden(parent) && parent.type_node().is_none() {
			return host_of_field(parent);
		}
		let name = if is(parent, Kind::PropertyAssignment) { name_of(parent) } else { "" };
		return Host { name, is_leaked: is(parent, Kind::ExportAssignment), ..Host::default() };
	};
	let list = variable.parent().expect("a variable is in a list");
	let is_constant = list.flags().intersects(NodeFlags::Const);
	Host {
		name: name_of(variable),
		declaration: Some(variable),
		statement: list.parent(),
		is_traceable: is_constant && variable.type_node().is_none() && holds_the_function(variable, function),
		is_leaked: false,
	}
}

fn host_of(function: N) -> Host {
	match function.kind() {
		Kind::FunctionDeclaration => {
			let name = name_of(function);
			Host {
				name,
				declaration: Some(function),
				statement: Some(function),
				is_traceable: !name.is_empty(),
				is_leaked: name.is_empty(),
			}
		}
		Kind::Constructor => host_of_constructor(function),
		Kind::MethodDeclaration | Kind::SetAccessor => host_of_method(function),
		_ => host_of_value(function),
	}
}

pub fn styled_receiver_of(component: N, scene: &Scene) -> DeclaredReceiver {
	let host = host_of_value(component);
	DeclaredReceiver {
		receiver: Receiver::of_component(scene.key(component), host.name),
		declaration: host.declaration.map(|declaration| scene.key(declaration)),
		is_exported: host.statement.is_some_and(|statement| has_modifier(statement, Kind::ExportKeyword)),
		is_leaked: host.declaration.is_none(),
		is_handed_out: is_handed_out(component),
	}
}

pub fn receiver_of(function: N, scene: &Scene) -> DeclaredReceiver {
	let host = host_of(function);
	let parameters = function.parameters();
	let has_decorator = is_decorated(function) || parameters.iter().any(|&parameter| is_decorated(parameter));
	let starts_with_this = parameters.first().is_some_and(|&first| name_of(first) == "this");
	let is_in_namespace = host.statement.and_then(|statement| statement.parent());
	DeclaredReceiver {
		receiver: Receiver {
			key: scene.key(function),
			name: host.name,
			root: root_of(function),
			owner: function.parent().filter(|&owner| is_class_like(owner)).map_or("", name_of),
			is_traceable: host.is_traceable && !has_decorator && !starts_with_this && !is_overloaded(function),
			is_component: is_jsx_file(scene.files.name(scene.id))
				&& host.name.starts_with(|c: char| c.is_ascii_uppercase()),
			is_member: matches!(function.kind(), Kind::MethodDeclaration | Kind::SetAccessor)
				|| host.declaration.is_some_and(|declaration| is(declaration, Kind::PropertyDeclaration))
				|| is_in_namespace.is_some_and(|parent| is(parent, Kind::ModuleBlock)),
		},
		declaration: host.declaration.map(|declaration| scene.key(declaration)),
		is_exported: host.statement.is_some_and(|statement| has_modifier(statement, Kind::ExportKeyword)),
		is_leaked: host.is_leaked || has_decorator,
		is_handed_out: is_handed_out(function),
	}
}

fn can_hold_a_candidate(annotation: N) -> bool {
	contains(annotation, &|node| {
		matches!(
			node.kind(),
			Kind::TypeReference | Kind::TypeLiteral | Kind::ImportType | Kind::NullKeyword | Kind::UndefinedKeyword
		)
	})
}

pub fn can_be_evidence(function: N, scene: &Scene) -> bool {
	is_jsx_file(scene.files.name(scene.id))
		|| function.function_like_data().is_some_and(|data| data.type_parameters.get().is_some())
		|| variable_holding(function).is_some_and(|variable| variable.type_node().is_some())
		|| function.parameters().iter().any(|parameter| {
			parameter.question_token().is_some()
				|| parameter.initializer().is_some()
				|| parameter.type_node().is_some_and(can_hold_a_candidate)
		})
}
