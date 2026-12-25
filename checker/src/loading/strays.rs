use super::configs::Parsed;
use crate::disk::is_file;
use crate::facts::Set;
use crate::workspace::folder_of;

pub(super) fn adopt_stray_tests(tests: &[String], projects: &mut [Parsed]) {
	let known: Set<String> = projects.iter().flat_map(|project| project.files.iter().cloned()).collect();
	for file in tests.iter().filter(|file| !known.contains(*file) && is_file(file)) {
		let is_above = |project: &&mut Parsed| {
			file.strip_prefix(folder_of(&project.config)).is_some_and(|rest| rest.starts_with('/'))
		};
		let nearest = projects.iter_mut().filter(is_above).max_by_key(|project| folder_of(&project.config).len());
		if let Some(project) = nearest {
			project.files.push(file.clone());
			project.has_strays = true;
		}
	}
}
