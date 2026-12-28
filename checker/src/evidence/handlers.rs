use rustc_hash::FxHashMap;
use tsrs_ast::Kind;

use super::escapes::is_public_variable;
use super::stages::Case;
use super::survey::Survey;
use crate::disk::read;
use crate::syntax::*;
use crate::threads::{parallel, threads};
use crate::workspace::{is_settings, stem_of};

type Modules<'a> = FxHashMap<&'static str, Vec<&'a Survey>>;

fn is_exported(name: N) -> bool {
	let declaration = name.parent().filter(|declaration| declaration.name() == Some(name));
	declaration.is_some_and(|declaration| match declaration.kind() {
		Kind::ExportSpecifier => true,
		Kind::FunctionDeclaration => has_modifier(declaration, Kind::ExportKeyword),
		Kind::VariableDeclaration => is_public_variable(declaration),
		_ => false,
	})
}

fn exports_named_in(text: &str, modules: &Modules) -> Vec<&'static str> {
	let parts = text.split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '$' | '-' | '.' | '_'));
	let handlers = parts.filter_map(|part| part.rsplit_once('.'));
	let found = handlers.flat_map(|(module, name)| {
		let known = modules.get(module).into_iter().flatten().filter_map(|survey| survey.names.get_key_value(name));
		known.filter(|(_, uses)| uses.iter().any(|&name| is_exported(name))).map(|(name, _)| *name)
	});
	found.collect()
}

impl Case<'_> {
	pub(super) fn record_handlers(&mut self) {
		let world = &self.crew.world;
		let surveys: Vec<&Survey> = self.surveys.iter().flatten().filter(|survey| !survey.is_test).collect();
		let mut modules = Modules::default();
		for survey in &surveys {
			modules.entry(stem_of(world.files.name(survey.id))).or_default().push(survey);
		}
		let listed = world.workspace.listed.iter().copied();
		let settings: Vec<&str> = listed.filter(|file| is_settings(file)).collect();
		let in_settings = parallel(&settings, threads(), |file| {
			read(file).map_or(Vec::new(), |text| exports_named_in(&text, &modules))
		});
		let in_code = parallel(&surveys, threads(), |survey| {
			survey.texts.iter().flat_map(|text| exports_named_in(text, &modules)).collect()
		});
		let names = [in_settings, in_code].concat().concat();
		self.ledger.names_used_untyped.extend(&names);
		self.ledger.names_used_outside.extend(names);
	}
}
