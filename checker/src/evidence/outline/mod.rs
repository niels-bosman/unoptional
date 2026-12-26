mod builder;
mod exposed;
mod globals;
mod private;
mod signature;

use rustc_hash::FxHashMap;
use tsrs_ast::{NodeFlags, SourceFile};
use tsrs_core::P;

use super::names::{EVERYTHING, Name};
use crate::facts::{FileId, Key, Set};
use crate::syntax::{N, is_augmentation};
use builder::{Builder, is_module_statement};
pub use globals::names_set_by;
use private::private_names;

pub struct Import {
	pub local: Name,
	pub imported: Name,
	pub specifier: N,
}

pub struct Outline {
	pub imports: Vec<Import>,
	pub names: Set<Name>,
	pub dependencies: Vec<(Name, Name)>,
	pub globals: Set<&'static str>,
	pub namespaces: FxHashMap<&'static str, Set<&'static str>>,
	pub private: Vec<(Name, &'static str)>,
	pub exported: Option<Set<Name>>,
}

#[derive(Default)]
pub struct FileOutline {
	pub imports: Vec<(Name, Name, Vec<FileId>)>,
	pub names: Vec<Name>,
	pub dependents: FxHashMap<Name, Vec<Name>>,
	pub globals: Set<&'static str>,
	pub used_globals: Vec<(&'static str, bool)>,
	pub exported: Option<Set<Name>>,
}

impl Outline {
	pub fn of(file: P<SourceFile>, candidates: &FxHashMap<N, Key>) -> Outline {
		let mut outline = Builder {
			candidates,
			imports: Vec::new(),
			names: Set::default(),
			exported: Set::default(),
			dependencies: Vec::new(),
			globals: Set::default(),
			namespaces: FxHashMap::default(),
			apart: Vec::new(),
			private: Vec::new(),
			private_names: private_names(file.get().statements().nodes()),
		};
		let statements = file.get().statements();
		let statements = statements.nodes();
		for &statement in statements {
			outline.statement(statement);
		}
		if !statements.iter().any(|&statement| is_module_statement(statement)) {
			outline.global_block(file.get().as_node());
		}
		let shows_everything = file.get().is_declaration_file()
			|| file.get().as_node().flags().intersects(NodeFlags::JavaScriptFile)
			|| statements.iter().any(|&statement| is_augmentation(statement))
			|| !statements.iter().any(|&statement| is_module_statement(statement))
			|| outline.exported.contains(&EVERYTHING);
		let Builder { imports, names, dependencies, globals, namespaces, private, exported, .. } = outline;
		let exported = (!shows_everything).then_some(exported);
		Outline { imports, names, dependencies, globals, namespaces, private, exported }
	}

	pub fn open_private(&mut self, is_open: impl Fn(&str) -> bool) {
		let open = self.private.iter().filter(|(_, member)| is_open(member));
		self.dependencies.extend(open.map(|&(class, member)| (class, Name::Signature(member))));
	}

	pub fn open_up(&mut self, is_open: impl Fn(&str) -> bool) {
		let open = self.namespaces.iter().filter(|(name, _)| is_open(name));
		self.globals.extend(open.flat_map(|(_, names)| names));
	}

	pub fn dependents(&self, globals: &Set<&'static str>) -> FxHashMap<Name, Vec<Name>> {
		let locals: Set<Name> = self.imports.iter().map(|import| import.local).collect();
		let mut dependents: FxHashMap<Name, Vec<Name>> = FxHashMap::default();
		for &(name, other) in &self.dependencies {
			let declared = other.text().map_or(other, Name::Text);
			let is_known = matches!(other, Name::Candidate(_))
				|| self.names.contains(&declared)
				|| locals.contains(&declared)
				|| other.text().is_some_and(|text| globals.contains(text));
			if other != name && is_known {
				dependents.entry(other).or_default().push(name);
			}
		}
		dependents
	}
}
