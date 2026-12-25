use rustc_hash::FxHashMap;
use tsrs_ast::{Kind, NodeFlags, SourceFile, is_external_or_common_js_module};
use tsrs_core::P;

use super::mentions::{EVERYTHING, Lead, Statement};
use crate::facts::Set;
use crate::syntax::*;

pub const DEFAULT: &str = "default";

#[derive(Default)]
pub struct Table {
	pub statements: Vec<Statement>,
	pub declared: FxHashMap<&'static str, Vec<u32>>,
	pub imported: FxHashMap<&'static str, Lead>,
	pub exported: FxHashMap<&'static str, (u32, Vec<Lead>)>,
	pub stars: Vec<&'static str>,
	pub specifiers: Set<&'static str>,
	pub factories: Vec<&'static str>,
	pub shows_everything: bool,
	pub is_seen_everywhere: bool,
	pub is_named_everywhere: bool,
	pub global: Vec<u32>,
}

pub fn first_name(path: &str) -> &str {
	path.split('.').next().unwrap_or(path)
}

impl Table {
	fn import(&mut self, node: N) -> Statement {
		let declaration = node.as_import_declaration();
		let from = text_of(Some(declaration.module_specifier));
		self.specifiers.insert(from);
		let clause = declaration.import_clause.map(|clause| clause.as_import_clause());
		let mut found: Vec<(&'static str, Lead)> = Vec::new();
		if let Some(name) = clause.and_then(|clause| clause.name) {
			found.push((name.text(), Lead::Module(from, DEFAULT)));
		}
		if let Some(bindings) = clause.and_then(|clause| clause.named_bindings) {
			if is(bindings, Kind::NamespaceImport) {
				found.push((name_of(bindings), Lead::Module(from, EVERYTHING)));
			} else {
				found.extend(bindings.elements().iter().map(|element| {
					let taken = text_of(element.property_name().or(element.name()));
					(name_of(*element), Lead::Module(from, taken))
				}));
			}
		}
		self.imported.extend(found.iter().copied());
		Statement { whole: found.into_iter().map(|(_, lead)| lead).collect(), ..Statement::default() }
	}

	fn show(&mut self, name: &'static str, lead: Lead) {
		let next = self.exported.len() as u32;
		self.exported.entry(name).or_insert_with(|| (next, Vec::new())).1.push(lead);
	}

	fn export(&mut self, node: N) -> Statement {
		let declaration = node.as_export_declaration();
		let from = declaration.module_specifier.map(|specifier| text_of(Some(specifier)));
		self.specifiers.extend(from);
		let lead = |name| from.map_or(Lead::Name(name), |from| Lead::Module(from, name));
		let mut found: Vec<(&'static str, Lead)> = Vec::new();
		match declaration.export_clause {
			Some(clause) if is(clause, Kind::NamespaceExport) => found.push((name_of(clause), lead(EVERYTHING))),
			Some(clause) => found.extend(
				clause
					.elements()
					.iter()
					.map(|element| (name_of(*element), lead(text_of(element.property_name().or(element.name()))))),
			),
			None => self.stars.extend(from),
		}
		let stars = from.filter(|_| declaration.export_clause.is_none()).map(|_| lead(EVERYTHING));
		let whole = found.iter().map(|(_, lead)| *lead).chain(stars).collect();
		for (name, lead) in found {
			self.show(name, lead);
		}
		Statement { whole, ..Statement::default() }
	}

	fn names_of(&mut self, node: N) -> Option<Vec<&'static str>> {
		match node.kind() {
			Kind::ExportAssignment => {
				self.shows_everything |= node.as_export_assignment().is_export_equals;
				Some(vec![DEFAULT])
			}
			Kind::VariableStatement => {
				let list = node.as_variable_statement().declaration_list.as_variable_declaration_list();
				Some(list.declarations.nodes().iter().copied().flat_map(names_declared_by).collect())
			}
			Kind::ImportEqualsDeclaration => Some(vec![name_of(node)]),
			_ => is_declaration(node).then(|| vec![name_of(node)]),
		}
	}

	fn statement(&mut self, node: N, at: u32) -> Statement {
		match node.kind() {
			Kind::ImportDeclaration | Kind::JSImportDeclaration => return self.import(node),
			Kind::ExportDeclaration => return self.export(node),
			_ => {}
		}
		let names = self.names_of(node);
		let statement = Statement::of(node, names.is_some());
		self.specifiers.extend(statement.whole.iter().filter_map(|lead| match lead {
			Lead::Module(from, _) => Some(*from),
			_ => None,
		}));
		let mut names = names.unwrap_or_default();
		if has_modifier(node, Kind::DefaultKeyword) || is(node, Kind::ExportAssignment) {
			names.push(DEFAULT);
			self.show(DEFAULT, Lead::Name(DEFAULT));
		} else if has_modifier(node, Kind::ExportKeyword) {
			for &name in &names {
				self.show(name, Lead::Name(name));
			}
		}
		for name in names {
			self.declared.entry(name).or_default().push(at);
		}
		Statement { is_augmentation: is_augmentation(node), ..statement }
	}

	fn keep_known(&self, leads: &mut Set<Lead>) {
		leads.retain(|lead| match lead {
			Lead::Name(name) | Lead::Member(name, _) => {
				self.declared.contains_key(name) || self.imported.contains_key(name)
			}
			_ => true,
		});
	}

	fn follow_changes(&mut self, statements: &mut [Statement]) {
		for at in 0..statements.len() {
			let changed = std::mem::take(&mut statements[at].changed);
			for &other in changed.iter().filter_map(|name| self.declared.get(name)).flatten() {
				let lead = Lead::Statement(at as u32);
				statements[other as usize].shown.insert(lead);
				statements[other as usize].whole.insert(lead);
			}
		}
	}

	pub fn of(file: P<SourceFile>) -> Table {
		let source = file.get();
		let mut table = Table::default();
		let mut statements: Vec<Statement> =
			(0..).zip(source.statements().nodes()).map(|(at, &statement)| table.statement(statement, at)).collect();
		for statement in &mut statements {
			table.keep_known(&mut statement.shown);
			table.keep_known(&mut statement.whole);
		}
		table.follow_changes(&mut statements);
		if source.as_node().flags().intersects(NodeFlags::JavaScriptFile) {
			table.shows_everything = true;
			statements.iter_mut().for_each(|statement| statement.steers = true);
		}
		let factories = source.pragmas().iter().filter_map(|pragma| pragma.args.get("factory"));
		table.factories = factories.map(|factory| first_name(&factory.value)).collect();
		let is_script = !is_external_or_common_js_module(file) && !source.file_name().ends_with(".json");
		let all = (0..).zip(&statements);
		table.global = all.filter(|(_, own)| is_script || own.is_augmentation).map(|(at, _)| at).collect();
		table.is_named_everywhere = source.global_exports().is_some();
		table.is_seen_everywhere = is_script
			|| table.is_named_everywhere
			|| !source.module_augmentations().is_empty()
			|| !source.pattern_ambient_modules().is_empty();
		Table { statements, ..table }
	}
}
