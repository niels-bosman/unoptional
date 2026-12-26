use tsrs_ast::Kind;

use super::dynamic_imports::record_dynamic_imports;
use super::ledger::Ledger;
use super::namespaces::is_property_read;
use super::survey::Survey;
use super::targets::files_among;
use crate::facts::{FileId, Key, relate, words_in};
use crate::lane::Lane;
use crate::syntax::*;
use crate::workspace::{World, is_declaration_file};

fn names_taken_by(declaration: N) -> Option<Vec<&'static str>> {
	let specifiers = match declaration.kind() {
		Kind::ImportDeclaration => {
			let clause = declaration.import_clause()?;
			if clause.name().is_some() {
				return None;
			}
			clause.as_import_clause().named_bindings.filter(|&bindings| is(bindings, Kind::NamedImports))?
		}
		Kind::ExportDeclaration => {
			declaration.as_export_declaration().export_clause.filter(|&clause| is(clause, Kind::NamedExports))?
		}
		_ => return None,
	};
	let names = children(specifiers).into_iter().map(|taken| text_of(taken.property_name().or(taken.name())));
	Some(names.collect())
}

fn takes_only_types(declaration: N) -> bool {
	is(declaration, Kind::ImportDeclaration) && declaration.import_clause().is_some_and(|clause| clause.is_type_only())
}

fn record_unresolved(world: &World, survey: &Survey, declaration: N, ledger: &mut Ledger) {
	let words = words_in(world.files.text(survey.id));
	match names_taken_by(declaration) {
		Some(names) => {
			ledger.names_used_outside.extend(names);
			ledger.names_near_unresolved_imports.extend(words);
		}
		None => ledger.names_used_outside.extend(words),
	}
}

fn record_specifiers(world: &World, lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
	for &specifier in &survey.specifiers {
		let targets: Vec<FileId> = files_among(lane.definitions_at(specifier)).collect();
		let leads_to_source = targets.iter().any(|&file| !is_declaration_file(world.files.name(file)));
		let parent = specifier.parent().expect("a specifier has a declaration");
		if !takes_only_types(parent) {
			ledger.imported_files.extend(targets.iter().copied().map(Key::file));
		}
		if !leads_to_source && world.should_resolve(specifier.text()) {
			record_unresolved(world, survey, parent, ledger);
		} else if world.workspace.has_module(specifier.text()) && !lane.is_known(specifier) {
			let default = is(parent, Kind::ImportDeclaration).then(|| parent.import_clause()).flatten().map(name_of);
			let names = names_taken_by(parent).into_iter().flatten().chain(default);
			ledger.names_used_outside.extend(names.filter(|name| !name.is_empty()));
		}
		if is(parent, Kind::ExportDeclaration) && parent.as_export_declaration().export_clause.is_none() {
			for target in targets {
				relate(&mut ledger.reexports_by_file, Key::file(survey.id), Key::file(target));
			}
		}
	}
}

fn record_reexports(lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
	for &name in survey.names.values().flatten() {
		let is_exported =
			name.parent().is_some_and(|parent| matches!(parent.kind(), Kind::ExportSpecifier | Kind::ExportAssignment));
		if is_exported {
			for definition in lane.definitions_at(name) {
				relate(&mut ledger.reexports_by_file, Key::file(survey.id), definition.key);
			}
		}
	}
}

pub fn record_modules(world: &World, lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
	if survey.is_test {
		return;
	}
	record_specifiers(world, lane, survey, ledger);
	record_reexports(lane, survey, ledger);
	record_dynamic_imports(world, lane, survey, ledger);
	let read = survey.names.iter().filter(|(_, uses)| uses.iter().any(|&name| is_property_read(name)));
	ledger.accessed_names.extend(read.map(|(text, _)| *text));
}
