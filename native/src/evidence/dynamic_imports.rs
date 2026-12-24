use tsrs_ast::Kind;
use tsrs_scanner::get_text_of_node;

use super::glob;
use super::ledger::Ledger;
use super::survey::Survey;
use super::targets::files_among;
use crate::facts::{FileId, Key, words_in};
use crate::lane::Lane;
use crate::syntax::*;
use crate::workspace::World;

fn is_async_component_import(call: N, survey: &Survey) -> bool {
	let is_awaited = call.parent().is_some_and(|parent| is(parent, Kind::AwaitExpression));
	!is_awaited
		&& ancestors(call).any(|parent| survey.wrappers.iter().any(|&(_, wrapped)| wrapped == parent))
		&& ancestors(call).any(|parent| is_call(parent) && callee_name(callee_of(parent)) == "defineAsyncComponent")
}

fn without_expressions(template: &str) -> String {
	let mut path = String::new();
	let mut rest = template;
	while let Some(start) = rest.find("${") {
		let Some(end) = rest[start..].find('}') else { break };
		path.push_str(&rest[..start]);
		path.push('*');
		rest = &rest[start + end + 1..];
	}
	path + rest
}

fn paths_in(call: N) -> Vec<(N, String)> {
	let mut paths = Vec::new();
	walk(call, &mut |node| match node.kind() {
		Kind::StringLiteral => paths.push((node, node.text().to_owned())),
		Kind::TemplateExpression => {
			let text = get_text_of_node(node);
			paths.push((node, without_expressions(&text[1..text.len() - 1])));
		}
		_ => {}
	});
	paths
}

pub fn record_dynamic_imports(world: &World, lane: &mut Lane, survey: &Survey, ledger: &mut Ledger) {
	for &call in survey.dynamic_imports.iter().filter(|&&call| !is_async_component_import(call, survey)) {
		for (node, path) in paths_in(call) {
			let targets: Vec<FileId> = files_among(lane.definitions_at(node)).collect();
			if !targets.is_empty() {
				ledger.open_modules.extend(targets.into_iter().map(Key::file));
			} else if path.contains('*') || !is(callee_of(call), Kind::ImportKeyword) {
				let matching = glob::sources_matching(&path, &world.workspace);
				ledger.open_modules.extend(matching.filter_map(|file| world.files.named(file)).map(Key::file));
			} else if world.should_resolve(&path) {
				ledger.names_used_outside.extend(words_in(world.files.text(survey.id)));
			}
		}
	}
}
