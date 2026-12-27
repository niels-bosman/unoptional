use std::collections::BTreeMap;

use tsrs_ast::Diagnostic;
use tsrs_core::P;
use tsrs_diagnostics::{CANNOT_READ_FILE_0, FILE_0_NOT_FOUND};
use tsrs_tsoptions::ParsedCommandLine;

use crate::skipped::ConfigProblem;
use crate::workspace::relative;

const SYNTAX_ERRORS: std::ops::Range<i32> = 1000..2000;

fn hides_settings(problem: &P<Diagnostic>) -> bool {
	let code = problem.code();
	SYNTAX_ERRORS.contains(&code) || code == FILE_0_NOT_FOUND.code() || code == CANNOT_READ_FILE_0.code()
}

pub(super) fn problems_in<'a>(
	configs: impl Iterator<Item = (&'a String, P<ParsedCommandLine>)>,
	root: &str,
) -> Vec<ConfigProblem> {
	let mut found: BTreeMap<String, String> = BTreeMap::new();
	for (config, parsed) in configs {
		for problem in
			parsed.get().get_config_file_parsing_diagnostics().iter().filter(|problem| hides_settings(problem))
		{
			let file = problem.file().map_or(config.as_str(), |file| file.get().file_name());
			let text = problem.localize().replace(&format!("{root}/"), "");
			found.entry(relative(root, file).to_owned()).or_insert(text);
		}
	}
	found.into_iter().map(|(config, problem)| ConfigProblem { config, problem }).collect()
}
