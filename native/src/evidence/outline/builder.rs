use rustc_hash::FxHashMap;
use tsrs_ast::Kind;

use super::Import;
use super::globals::{is_augmentation, is_declaration, named, names_bound_by};
use crate::evidence::names::{DEFAULT, EVERYTHING, Name};
use crate::facts::{Key, Set};
use crate::syntax::*;

pub(super) struct Builder<'a> {
	pub candidates: &'a FxHashMap<N, Key>,
	pub imports: Vec<Import>,
	pub names: Set<Name>,
	pub dependencies: Vec<(Name, Name)>,
	pub globals: Set<&'static str>,
}

pub(super) fn is_module_statement(node: N) -> bool {
	matches!(
		node.kind(),
		Kind::ImportDeclaration
			| Kind::JSImportDeclaration
			| Kind::ExportDeclaration
			| Kind::ExportAssignment
			| Kind::ImportEqualsDeclaration
	) || has_modifier(node, Kind::ExportKeyword)
}

impl Builder<'_> {
	pub(super) fn declare(&mut self, names: &[Name], node: N) {
		let exposed = self.names_exposed_by(node);
		for &name in names {
			self.names.insert(name);
			self.dependencies.extend(exposed.iter().map(|&other| (name, other)));
		}
	}

	fn connect(&mut self, node: N) {
		let hub = Name::Statement(offset(node.pos()));
		for name in self.names_exposed_by(node) {
			self.names.extend([name, hub]);
			self.dependencies.extend([(name, hub), (hub, name)]);
		}
	}

	fn import(&mut self, node: N) {
		let declaration = node.as_import_declaration();
		let specifier = declaration.module_specifier;
		let Some(clause) = declaration.import_clause.filter(|_| is(specifier, Kind::StringLiteral)) else { return };
		let clause = clause.as_import_clause();
		self.imports.extend(clause.name.map(|name| Import {
			local: Name::Text(name.text()),
			imported: DEFAULT,
			specifier,
		}));
		let Some(bindings) = clause.named_bindings else { return };
		if is(bindings, Kind::NamespaceImport) {
			let local = Name::Text(name_of(bindings));
			self.imports.push(Import { local, imported: EVERYTHING, specifier });
			return;
		}
		self.imports.extend(bindings.elements().iter().map(|element| Import {
			local: Name::Text(name_of(*element)),
			imported: Name::Text(text_of(element.property_name().or(element.name()))),
			specifier,
		}));
	}

	fn link(&mut self, from: Option<N>, exported: &'static str, imported: &'static str) {
		self.names.insert(Name::Text(exported));
		let origin = match from {
			Some(specifier) => {
				let local = Name::Export(exported, specifier.text());
				self.imports.push(Import { local, imported: Name::Text(imported), specifier });
				local
			}
			None => Name::Text(imported),
		};
		self.dependencies.push((Name::Text(exported), origin));
	}

	fn export(&mut self, node: N) {
		let declaration = node.as_export_declaration();
		let from = declaration.module_specifier.filter(|&specifier| is(specifier, Kind::StringLiteral));
		let Some(clause) = declaration.export_clause else { return self.link(from, "*", "*") };
		if is(clause, Kind::NamespaceExport) {
			return self.link(from, name_of(clause), "*");
		}
		for element in clause.elements() {
			let exported = name_of(*element);
			let imported = text_of(element.property_name().or(element.name()));
			if exported != imported || from.is_some() {
				self.link(from, exported, imported);
			}
		}
	}

	pub(super) fn statement(&mut self, node: N) {
		match node.kind() {
			Kind::ImportDeclaration | Kind::JSImportDeclaration => self.import(node),
			Kind::ExportDeclaration => self.export(node),
			Kind::ExportAssignment => {
				if let Some(value) = node.expression() {
					self.declare(&[DEFAULT], value);
				}
			}
			Kind::ImportEqualsDeclaration => self.declare(&[Name::Text(name_of(node))], node),
			Kind::VariableStatement => {
				let list = node.as_variable_statement().declaration_list.as_variable_declaration_list();
				for &declaration in list.declarations.nodes() {
					self.declare(&names_bound_by(declaration), declaration);
				}
			}
			_ if is_augmentation(node) => self.global_block(node),
			_ if is_declaration(node) => {
				let mut names = named(name_of(node));
				if has_modifier(node, Kind::DefaultKeyword) {
					names.push(DEFAULT);
				}
				self.declare(&names, node);
			}
			_ => self.connect(node),
		}
	}
}
