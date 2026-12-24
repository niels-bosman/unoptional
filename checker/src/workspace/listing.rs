use std::process::{Command, Stdio};

use tsrs_core::json::{Value, unmarshal};

use super::read;

const YARN_ITSELF: &str = ".yarn";

fn walk_folder(root: &str, folder: &str, found: &mut Vec<String>) {
	for entry in std::fs::read_dir(format!("{root}/{folder}")).into_iter().flatten().flatten() {
		let name = entry.file_name().to_string_lossy().into_owned();
		let path = if folder.is_empty() { name.clone() } else { format!("{folder}/{name}") };
		if name == "node_modules" || name == ".git" || name == YARN_ITSELF {
			continue;
		}
		if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
			walk_folder(root, &path, found);
		} else if name.contains('.') {
			found.push(path);
		}
	}
}

pub(super) fn list_files(root: &str) -> Vec<String> {
	let listed = Command::new("git")
		.args(["ls-files", "-co", "--exclude-standard", "-z"])
		.current_dir(root)
		.stdin(Stdio::null())
		.stderr(Stdio::null())
		.output();
	match listed {
		Ok(output) if output.status.success() => String::from_utf8_lossy(&output.stdout)
			.split('\0')
			.filter(|file| !file.is_empty() && !file.split('/').any(|folder| folder == YARN_ITSELF))
			.map(str::to_owned)
			.collect(),
		_ => {
			let mut found = Vec::new();
			walk_folder(root, "", &mut found);
			found
		}
	}
}

pub(super) fn read_manifest(file: &str) -> (Option<String>, bool) {
	let content = read(file).and_then(|text| unmarshal(&text).ok());
	let Some(Value::Object(fields)) = content else { return (None, false) };
	let name = match fields.get("name") {
		Some(Value::String(name)) => Some(name.to_string()),
		_ => None,
	};
	let is_extension = matches!(fields.get("engines"), Some(Value::Object(engines)) if engines.get("vscode").is_some());
	(name, is_extension || matches!(fields.get("private"), Some(Value::Bool(true))))
}
