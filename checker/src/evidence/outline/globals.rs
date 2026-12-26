use tsrs_ast::Kind;

use super::builder::Builder;
use crate::evidence::names::{DEFAULT, Name};
use crate::syntax::*;

pub(super) fn names_bound_by(declaration: N) -> Vec<Name> {
	names_declared_by(declaration).into_iter().map(Name::Text).collect()
}

pub fn names_set_by(statement: N) -> Vec<Name> {
	let mut names = vec![DEFAULT, Name::Statement(offset(statement.pos()))];
	if is(statement, Kind::VariableStatement) {
		let list = statement.as_variable_statement().declaration_list.as_variable_declaration_list();
		names.extend(list.declarations.nodes().iter().flat_map(|&declaration| names_bound_by(declaration)));
	} else if is_declaration(statement) {
		names.extend(names_bound_by(statement));
	}
	names
}

pub(super) fn named(text: &'static str) -> Vec<Name> {
	if text.is_empty() { Vec::new() } else { vec![Name::Text(text)] }
}

type Namespace = Option<&'static str>;

fn declarations_in(node: N, namespace: Namespace, found: &mut Vec<(N, Namespace)>) {
	node.for_each_child(&mut |child| {
		if is(child, Kind::VariableDeclaration) || is_declaration(child) {
			found.push((child, namespace));
		}
		if !is_function(child) {
			let is_namespace = is(child, Kind::ModuleDeclaration) && !is_augmentation(child);
			let inside = if is_namespace { namespace.or(Some(name_of(child))) } else { namespace };
			declarations_in(child, inside, found);
		}
		false
	});
}

impl Builder<'_> {
	fn declare_global(&mut self, names: &[Name], node: N, namespace: Namespace) {
		self.declare(names, node);
		let texts = names.iter().filter_map(|name| match name {
			Name::Text(text) => Some(*text),
			_ => None,
		});
		match namespace {
			Some(namespace) => self.namespaces.entry(namespace).or_default().extend(texts),
			None => self.globals.extend(texts),
		}
	}

	pub(super) fn global_block(&mut self, block: N) {
		let mut found = Vec::new();
		declarations_in(block, None, &mut found);
		for (node, namespace) in found {
			match node.kind() {
				Kind::InterfaceDeclaration => {
					self.declare_global(&named(name_of(node)), node, namespace);
					for &member in node.members() {
						self.declare_global(&named(name_of(member)), member, namespace);
					}
				}
				Kind::VariableDeclaration => self.declare_global(&names_bound_by(node), node, namespace),
				_ if !is_augmentation(node) => self.declare_global(&[Name::Text(name_of(node))], node, namespace),
				_ => {}
			}
		}
	}
}
