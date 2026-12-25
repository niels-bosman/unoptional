use rustc_hash::FxHashMap;
use tsrs_ast::Kind;

use super::index::Index;
use super::ledger::Ledger;
use super::survey::Survey;
use super::targets::files_among;
use crate::facts::{FileId, Key, Relation, Set, relate, related};
use crate::lane::Lane;
use crate::syntax::*;

pub fn is_property_read(name: N) -> bool {
	let Some(parent) = name.parent() else { return false };
	match parent.kind() {
		Kind::PropertyAccessExpression => parent.name() == Some(name),
		Kind::BindingElement => parent.property_name().or(parent.name()) == Some(name),
		_ => false,
	}
}

fn declares_name(name: N) -> bool {
	name.parent().is_some_and(|parent| {
		matches!(
			parent.kind(),
			Kind::NamespaceImport | Kind::NamespaceExport | Kind::ExportSpecifier | Kind::ImportSpecifier
		)
	})
}

fn reads_one_member(name: N) -> bool {
	let Some(parent) = name.parent() else { return false };
	match parent.kind() {
		Kind::PropertyAccessExpression => {
			parent.expression() == Some(name)
				|| (parent.name() == Some(name) && parent.parent().is_some_and(is_property_access))
		}
		Kind::QualifiedName => parent.as_qualified_name().left == name,
		Kind::TypeQuery => true,
		_ => false,
	}
}

fn can_name_a_module(name: N, index: &Index, loaded: &Set<FileId>) -> bool {
	related(&index.reexported, &name.text()).any(|file| loaded.contains(file))
		|| !(is_property_read(name) || is_only_a_name(name))
}

pub fn record_namespaces(lane: &mut Lane, survey: &Survey, index: &Index, loaded: &Set<FileId>, ledger: &mut Ledger) {
	if survey.is_test {
		return;
	}
	let names = survey.names.iter().filter(|(text, _)| index.namespace_names.contains(*text));
	for &name in names
		.flat_map(|(_, names)| names)
		.filter(|&&name| !declares_name(name) && !reads_one_member(name) && can_name_a_module(name, index, loaded))
	{
		ledger.open_modules.extend(files_among(lane.definitions_at(name)).map(Key::file));
	}
}

fn kebab_case(name: &str) -> String {
	let mut result = String::new();
	let mut follows_word = false;
	for c in name.chars() {
		if c.is_ascii_uppercase() && follows_word {
			result.push('-');
		}
		follows_word = c.is_ascii_alphanumeric() || c == '_';
		result.extend(c.to_lowercase());
	}
	result
}

pub struct Globals {
	pub names: Set<&'static str>,
	by_spelling: Relation<String, &'static str>,
}

impl Globals {
	pub fn new(names: Set<&'static str>) -> Globals {
		let mut by_spelling = Relation::default();
		for &name in &names {
			relate(&mut by_spelling, name.to_owned(), name);
			relate(&mut by_spelling, kebab_case(name), name);
		}
		Globals { names, by_spelling }
	}

	pub fn used_in(&self, survey: &Survey) -> Vec<(&'static str, bool)> {
		let named = survey.names.iter().filter(|(name, _)| self.names.contains(*name));
		let mut used: FxHashMap<&'static str, bool> =
			named.map(|(&name, uses)| (name, uses.iter().any(|&node| is_only_a_name(node)))).collect();
		for name in survey.texts.iter().filter_map(|&text| self.by_spelling.get(text)).flatten() {
			used.entry(name).or_insert(true);
		}
		used.into_iter().collect()
	}
}
