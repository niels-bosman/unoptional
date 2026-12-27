use std::sync::Arc;

use rustc_hash::FxHashMap;
use tsrs_core::{CompilerOptions, P};
use tsrs_tsoptions::ParsedCommandLine;

use crate::facts::Set;
use crate::workspace::resolve;

pub(super) struct Parsed {
	pub config: String,
	pub files: Vec<String>,
	pub options: P<CompilerOptions>,
	pub has_strays: bool,
}

pub(super) fn follow_base_url(mut config: ParsedCommandLine) -> ParsedCommandLine {
	let parsed = &mut config.parsed_config.compiler_options;
	if let Some(found) = parsed.filter(|options| !options.get().base_url.is_empty()) {
		let mut options = found.get().clone();
		let paths = Arc::make_mut(options.paths.get_or_insert_default());
		paths.entry("*".into()).or_default();
		for (pattern, targets) in paths {
			targets.get_or_insert_default().push(pattern.clone());
		}
		options.paths_base_path.clone_from(&options.base_url);
		*parsed = Some(P::new(options));
	}
	config
}

pub(super) fn references_of(parsed: P<ParsedCommandLine>) -> Vec<String> {
	let references = parsed.get().project_references().iter().map(|reference| {
		if reference.path.ends_with(".json") {
			reference.path.clone()
		} else {
			resolve(&reference.path, "tsconfig.json")
		}
	});
	references.collect()
}

pub(super) fn visit(
	config: &str,
	known: &FxHashMap<String, Option<P<ParsedCommandLine>>>,
	seen: &mut Set<String>,
	ordered: &mut Vec<Parsed>,
) {
	let Some(Some(parsed)) = known.get(config).filter(|_| seen.insert(config.to_owned())) else { return };
	for reference in references_of(*parsed) {
		visit(&reference, known, seen, ordered);
	}
	let files = parsed.get().file_names().to_vec();
	if let Some(options) = parsed.get().compiler_options().filter(|_| !files.is_empty()) {
		ordered.push(Parsed { config: config.to_owned(), files, options, has_strays: false });
	}
}
