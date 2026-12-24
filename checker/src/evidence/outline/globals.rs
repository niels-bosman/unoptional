use tsrs_ast::Kind;

use super::builder::Builder;
use crate::evidence::names::Name;
use crate::syntax::*;

pub(super) fn names_bound_by(declaration: N) -> Vec<Name> {
	let Some(name) = declaration.name() else { return Vec::new() };
	let elements = children(name).into_iter().filter(|&child| is(child, Kind::BindingElement));
	named(text_of(Some(name))).into_iter().chain(elements.flat_map(names_bound_by)).collect()
}

pub(super) fn is_declaration(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::FunctionDeclaration
			| Kind::ClassDeclaration
			| Kind::InterfaceDeclaration
			| Kind::TypeAliasDeclaration
			| Kind::EnumDeclaration
			| Kind::ModuleDeclaration
	)
}

pub(super) fn is_augmentation(node: N) -> bool {
	is(node, Kind::ModuleDeclaration)
		&& node.name().is_some_and(|name| is(name, Kind::StringLiteral) || name.text() == "global")
}

pub(super) fn named(text: &'static str) -> Vec<Name> {
	if text.is_empty() { Vec::new() } else { vec![Name::Text(text)] }
}

impl Builder<'_> {
	fn declare_global(&mut self, names: &[Name], node: N) {
		self.declare(names, node);
		self.globals.extend(names.iter().filter_map(|name| match name {
			Name::Text(text) => Some(*text),
			_ => None,
		}));
	}

	pub(super) fn global_block(&mut self, block: N) {
		let mut nodes = Vec::new();
		walk(block, &mut |node| {
			if is(node, Kind::VariableDeclaration) || is_declaration(node) {
				nodes.push(node);
			}
		});
		for node in nodes {
			match node.kind() {
				Kind::InterfaceDeclaration => {
					self.declare_global(&named(name_of(node)), node);
					for &member in node.members() {
						self.declare_global(&named(name_of(member)), member);
					}
				}
				Kind::VariableDeclaration => self.declare_global(&names_bound_by(node), node),
				_ if !is_augmentation(node) => self.declare_global(&[Name::Text(name_of(node))], node),
				_ => {}
			}
		}
	}
}
