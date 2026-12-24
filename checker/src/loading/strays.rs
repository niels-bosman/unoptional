use super::configs::Parsed;
use crate::facts::Set;
use crate::workspace::{Workspace, folder_of, is_java_script, is_sample, is_script};

pub(super) fn adopt_stray_tests(workspace: &Workspace, projects: &mut [Parsed]) {
	let known: Set<String> = projects.iter().flat_map(|project| project.files.iter().cloned()).collect();
	let is_stray = |file: &str| {
		is_script(file)
			&& !is_java_script(file)
			&& workspace.is_test(file)
			&& !is_sample(workspace.relative(file))
			&& !known.contains(file)
	};
	for &file in workspace.sources.iter().filter(|file| is_stray(file)) {
		let is_above = |project: &&mut Parsed| {
			file.strip_prefix(folder_of(&project.config)).is_some_and(|rest| rest.starts_with('/'))
		};
		let nearest = projects.iter_mut().filter(is_above).max_by_key(|project| folder_of(&project.config).len());
		if let Some(project) = nearest {
			project.files.push(file.to_owned());
			project.has_strays = true;
		}
	}
}
