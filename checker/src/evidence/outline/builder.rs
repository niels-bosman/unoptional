use rustc_hash::FxHashMap;
use tsrs_ast::{Kind, NodeFlags};

use super::Import;
use super::globals::{is_augmentation, is_declaration, named, names_bound_by};
use super::private::private_members;
use super::signature::seen_only_by_callers;
use crate::evidence::names::{DEFAULT, EVERYTHING, Name};
use crate::facts::{Key, Set};
use crate::syntax::*;

pub(super) struct Builder<'a> {
	pub candidates: &'a FxHashMap<N, Key>,
	pub imports: Vec<Import>,
	pub names: Set<Name>,
	pub exported: Set<Name>,
	pub dependencies: Vec<(Name, Name)>,
	pub globals: Set<&'static str>,
	pub namespaces: FxHashMap<&'static str, Set<&'static str>>,
	pub apart: Vec<N>,
	pub private: Vec<(Name, &'static str)>,
	pub private_names: Set<&'static str>,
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

fn arguments_without_effect(statement: N) -> Vec<N> {
	let is_typed = is(statement, Kind::ExpressionStatement) && !statement.flags().intersects(NodeFlags::JavaScriptFile);
	let call = is_typed.then_some(statement).and_then(|node| node.expression());
	let call = call.filter(|&call| is_call(call) && !matches!(callee_name(callee_of(call)), "push" | "unshift"));
	call.map_or_else(Vec::new, |call| call.arguments().to_vec())
}

fn can_be_narrowed(argument: N) -> bool {
	is(argument, Kind::Identifier) || is_property_access(argument) || is(argument, Kind::ElementAccessExpression)
}

impl Builder<'_> {
	pub(super) fn declare(&mut self, names: &[Name], node: N) {
		let parts = seen_only_by_callers(node);
		let private = private_members(node);
		self.apart = parts.iter().chain(&private).copied().collect();
		let exposed = self.names_exposed_by(node);
		self.apart.clear();
		let given = private.iter().copied().filter(|&member| is(member, Kind::Parameter));
		let in_signature: Set<Name> =
			parts.into_iter().chain(given).flat_map(|part| self.names_exposed_by(part)).collect();
		for member in private {
			let name = name_of(member);
			self.declare(&[Name::Text(name)], member);
			self.private.extend(names.iter().map(|&class| (class, name)));
		}
		for &name in names {
			self.names.insert(name);
			self.dependencies.extend(exposed.iter().map(|&other| (name, other)));
			let signature = name.text().map_or(name, Name::Signature);
			self.dependencies.extend(in_signature.iter().map(|&other| (signature, other)));
		}
	}

	fn connect(&mut self, node: N) {
		let hub = Name::Statement(offset(node.pos()));
		self.apart = arguments_without_effect(node);
		let exposed = self.names_exposed_by(node);
		let arguments: Vec<_> = std::mem::take(&mut self.apart)
			.into_iter()
			.map(|argument| (argument, self.names_exposed_by(argument)))
			.collect();
		for (argument, names) in &arguments {
			let own = names.iter().filter_map(|name| name.text()).map(Name::Text);
			self.dependencies.extend(own.clone().map(|name| (name, hub)));
			if can_be_narrowed(*argument) {
				let others = arguments.iter().filter(|(other, _)| other != argument).flat_map(|(_, names)| names);
				self.dependencies.extend(own.flat_map(|name| others.clone().map(move |&other| (name, other))));
			}
		}
		for name in exposed {
			let connected = name.text().map_or(name, Name::Text);
			self.names.extend([connected, hub]);
			self.dependencies.extend([(connected, hub), (hub, name)]);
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
		self.exported.insert(Name::Text(exported));
		let origin = match from {
			Some(specifier) => {
				let local = Name::Export(exported, specifier.text());
				self.imports.push(Import { local, imported: Name::Text(imported), specifier });
				local
			}
			None => {
				self.dependencies.push((Name::Signature(exported), Name::Signature(imported)));
				Name::Text(imported)
			}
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
			self.exported.insert(Name::Text(exported));
			if exported != imported || from.is_some() {
				self.link(from, exported, imported);
			}
		}
	}

	fn declare_in_module(&mut self, names: &[Name], node: N, is_exported: bool) {
		if is_exported {
			self.exported.extend(names);
		}
		self.declare(names, node);
	}

	pub(super) fn statement(&mut self, node: N) {
		let is_exported = has_modifier(node, Kind::ExportKeyword);
		match node.kind() {
			Kind::ImportDeclaration | Kind::JSImportDeclaration => self.import(node),
			Kind::ExportDeclaration => self.export(node),
			Kind::ExportAssignment => {
				if let Some(value) = node.expression() {
					self.declare_in_module(&[DEFAULT], value, true);
				}
			}
			Kind::ImportEqualsDeclaration => self.declare_in_module(&[Name::Text(name_of(node))], node, is_exported),
			Kind::VariableStatement => {
				let list = node.as_variable_statement().declaration_list.as_variable_declaration_list();
				for &declaration in list.declarations.nodes() {
					self.declare_in_module(&names_bound_by(declaration), declaration, is_exported);
				}
			}
			_ if is_augmentation(node) => {
				self.global_block(node);
				for inner in node.body().map(children).into_iter().flatten().filter(|&inner| is_module_statement(inner))
				{
					self.statement(inner);
				}
			}
			_ if is_declaration(node) => {
				let mut names = named(name_of(node));
				if has_modifier(node, Kind::DefaultKeyword) {
					names.push(DEFAULT);
				}
				self.declare_in_module(&names, node, is_exported);
			}
			_ => self.connect(node),
		}
	}
}
