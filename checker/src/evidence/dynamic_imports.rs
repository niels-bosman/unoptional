use tsrs_ast::Kind;

use super::glob::{self, ANY_PATH};
use super::ledger::Ledger;
use super::survey::Survey;
use super::targets::files_among;
use crate::facts::{FileId, Key, words_in};
use crate::lane::Lane;
use crate::syntax::*;
use crate::workspace::{World, folder_of};

fn is_async_component_import(call: N, survey: &Survey) -> bool {
	let is_awaited = call.parent().is_some_and(|parent| is(parent, Kind::AwaitExpression));
	!is_awaited
		&& ancestors(call).any(|parent| survey.wrappers.iter().any(|&(_, wrapped)| wrapped == parent))
		&& ancestors(call).any(|parent| is_call(parent) && callee_name(callee_of(parent)) == "defineAsyncComponent")
}

fn without_expressions(template: N) -> String {
	let template = template.as_template_expression();
	let mut path = template.head.text().to_owned();
	for span in template.template_spans.nodes() {
		path.push_str(ANY_PATH);
		path.push_str(span.as_template_span().literal.text());
	}
	path
}

fn is_only_a_variable(path: &str) -> bool {
	path.starts_with(ANY_PATH) && !path.contains(|c: char| c.is_ascii_alphanumeric())
}

fn paths_in(call: N) -> Vec<(N, String)> {
	let mut paths = Vec::new();
	let mut add = |node: N| match node.kind() {
		Kind::StringLiteral | Kind::NoSubstitutionTemplateLiteral => paths.push((node, node.text().to_owned())),
		Kind::TemplateExpression => {
			let path = without_expressions(node);
			if !is_only_a_variable(&path) {
				paths.push((node, path));
			}
		}
		_ => {}
	};
	if let Some(&first) = call.arguments().first() {
		walk(first, &mut add);
	}
	paths.retain(|(_, path)| !path.starts_with('!'));
	paths
}

pub fn record_dynamic_imports(world: &World, lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
	for &call in survey.dynamic_imports.iter().filter(|&&call| !is_async_component_import(call, survey)) {
		for (node, path) in paths_in(call) {
			let targets: Vec<FileId> = files_among(lane.definitions_at(node)).collect();
			if !targets.is_empty() {
				ledger.open_modules.extend(targets.into_iter().map(Key::file));
			} else if path.contains('*') || !is(callee_of(call), Kind::ImportKeyword) {
				let matching = glob::sources_matching(&path, folder_of(world.files.name(survey.id)), &world.workspace);
				ledger.open_modules.extend(matching.filter_map(|file| world.files.named(file)).map(Key::file));
			} else if world.should_resolve(&path) {
				ledger.names_used_outside.extend(words_in(world.files.text(survey.id)));
			}
		}
	}
}
