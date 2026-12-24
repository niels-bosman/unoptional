mod builder;
mod exposed;
mod globals;

use rustc_hash::FxHashMap;
use tsrs_ast::SourceFile;
use tsrs_core::P;

use super::names::Name;
use crate::facts::{FileId, Key, Set};
use crate::syntax::N;
use builder::{Builder, is_module_statement};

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
}

#[derive(Default)]
pub struct FileOutline {
	pub imports: Vec<(Name, Name, Vec<FileId>)>,
	pub names: Vec<Name>,
	pub dependents: FxHashMap<Name, Vec<Name>>,
	pub globals: Set<&'static str>,
	pub used_globals: Vec<(&'static str, bool)>,
}

impl Outline {
	pub fn of(file: P<SourceFile>, candidates: &FxHashMap<N, Key>) -> Outline {
		let mut outline = Builder {
			candidates,
			imports: Vec::new(),
			names: Set::default(),
			dependencies: Vec::new(),
			globals: Set::default(),
		};
		let statements = file.get().statements();
		let statements = statements.nodes();
		for &statement in statements {
			outline.statement(statement);
		}
		if !statements.iter().any(|&statement| is_module_statement(statement)) {
			outline.global_block(file.get().as_node());
		}
		let Builder { imports, names, dependencies, globals, .. } = outline;
		Outline { imports, names, dependencies, globals }
	}

	pub fn dependents(&self, globals: &Set<&'static str>) -> FxHashMap<Name, Vec<Name>> {
		let locals: Set<Name> = self.imports.iter().map(|import| import.local).collect();
		let mut dependents: FxHashMap<Name, Vec<Name>> = FxHashMap::default();
		for &(name, other) in &self.dependencies {
			let is_known = self.names.contains(&other)
				|| locals.contains(&other)
				|| match other {
					Name::Candidate(_) => true,
					Name::Text(text) => globals.contains(text),
					_ => false,
				};
			if other != name && is_known {
				dependents.entry(other).or_default().push(name);
			}
		}
		dependents
	}
}
