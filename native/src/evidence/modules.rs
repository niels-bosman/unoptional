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

fn record_specifiers(world: &World, lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
	for &specifier in &survey.specifiers {
		let targets: Vec<FileId> = files_among(lane.definitions_at(specifier)).collect();
		let leads_to_source = targets.iter().any(|&file| !is_declaration_file(world.files.name(file)));
		if !leads_to_source && world.should_resolve(specifier.text()) {
			ledger.names_used_outside.extend(words_in(world.files.text(survey.id)));
		}
		let parent = specifier.parent().expect("a specifier has a declaration");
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
