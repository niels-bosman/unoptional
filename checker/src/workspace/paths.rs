use std::path::{Component, Path, PathBuf};

fn extension_in(file: &str, wanted: &[&str]) -> bool {
	file.rsplit_once('.').is_some_and(|(_, ending)| wanted.contains(&ending))
}

const SCRIPTS: [&str; 12] = ["js", "jsx", "ts", "tsx", "cjs", "cjsx", "cts", "ctsx", "mjs", "mjsx", "mts", "mtsx"];

pub fn is_script(file: &str) -> bool {
	extension_in(file, &SCRIPTS)
}

pub fn is_java_script(file: &str) -> bool {
	extension_in(file, &["js", "jsx", "cjs", "cjsx", "mjs", "mjsx"])
}

pub(super) fn is_type_script(file: &str) -> bool {
	is_script(file) && !is_java_script(file) && !is_declaration_file(file)
}

pub fn is_declaration_file(file: &str) -> bool {
	[".d.ts", ".d.cts", ".d.mts"].iter().any(|ending| file.ends_with(ending))
}

pub fn is_outside(file: &str) -> bool {
	file.contains("/node_modules/") || file.starts_with("bundled:")
}

fn without_extension(path: &str) -> &str {
	match path.rsplit_once('.') {
		Some((stem, _)) if is_source(path) => stem,
		_ => path,
	}
}

pub(super) fn module_of(file: &str) -> &str {
	let stem = without_extension(file);
	stem.strip_suffix("/index").unwrap_or(stem)
}

pub(super) fn is_source(file: &str) -> bool {
	(is_script(file) || extension_in(file, &["vue", "svelte", "astro", "mdx", "md"])) && !is_declaration_file(file)
}

const TEST_FOLDERS: [&str; 9] =
	["__tests__", "__mocks__", "__fixtures__", "fixtures", "test", "tests", "e2e", "cypress", ".storybook"];

const TEST_PARTS: [&str; 11] =
	["test", "spec", "test-d", "stories", "story", "cy", "e2e", "mock", "mocks", "fixture", "fixtures"];

pub(super) fn is_sample(path: &str) -> bool {
	folder_of(path).split('/').any(|folder| matches!(folder, "__fixtures__" | "fixtures"))
}

pub fn is_story(file: &str) -> bool {
	base_name(file).split('.').any(|part| matches!(part, "stories" | "story"))
}

pub(super) fn is_test_path(path: &str) -> bool {
	let (folders, name) = path.rsplit_once('/').unwrap_or(("", path));
	let parts: Vec<&str> = name.split('.').collect();
	folders.split('/').any(|folder| TEST_FOLDERS.contains(&folder))
		|| (parts.len() > 2 && parts[1..parts.len() - 1].iter().any(|part| TEST_PARTS.contains(part)))
}

pub fn folder_of(file: &str) -> &str {
	file.rsplit_once('/').map_or("", |(folder, _)| folder)
}

pub fn base_name(file: &str) -> &str {
	file.rsplit_once('/').map_or(file, |(_, name)| name)
}

pub fn with_slashes(path: &Path) -> String {
	let path = path.to_string_lossy();
	if !cfg!(windows) {
		return path.into_owned();
	}
	let path = path.replace('\\', "/");
	match path.strip_prefix("//?/UNC/") {
		Some(share) => format!("//{share}"),
		None => path.strip_prefix("//?/").unwrap_or(&path).to_owned(),
	}
}

pub fn real_path(path: &str) -> String {
	std::fs::canonicalize(path).map_or_else(|_| path.to_owned(), |path| with_slashes(&path))
}

pub fn resolve(folder: &str, path: &str) -> String {
	let mut resolved = PathBuf::new();
	for part in Path::new(folder).join(path).components() {
		match part {
			Component::ParentDir => {
				resolved.pop();
			}
			Component::CurDir => {}
			other => resolved.push(other),
		}
	}
	with_slashes(&resolved)
}

pub fn read(file: &str) -> Option<String> {
	let text = String::from_utf8_lossy(&std::fs::read(file).ok()?).into_owned();
	Some(text.strip_prefix('\u{feff}').map(str::to_owned).unwrap_or(text))
}

pub fn is_file(path: &str) -> bool {
	std::fs::metadata(path).is_ok_and(|found| found.is_file())
}
