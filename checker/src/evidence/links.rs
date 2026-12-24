use tsrs_ast::Kind;

use super::index::Link;
use super::survey::Survey;
use crate::lane::Lane;
use crate::syntax::*;

fn imported_in(loader: N) -> N {
	let mut specifier = None;
	walk(loader, &mut |node| {
		if is_call(node) && is(callee_of(node), Kind::ImportKeyword) {
			specifier = specifier.or(node.arguments().first().copied());
		}
	});
	specifier.unwrap_or(loader)
}

pub fn links_in(lane: &mut Lane, survey: &Survey) -> Vec<Link> {
	let mut links = Vec::new();
	for &(variable, wrapped) in &survey.wrappers {
		links.push(Link {
			name: name_of(variable),
			declares: Some(survey.key(variable)),
			targets: lane.definitions_at(imported_in(wrapped)),
		});
	}
	for &name in &survey.renames {
		let targets = lane.definitions_at(name);
		if !targets.is_empty() {
			links.push(Link { name: name.text(), declares: None, targets });
		}
	}
	links
}
