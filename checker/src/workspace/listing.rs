use std::process::{Command, Stdio};
use std::thread::JoinHandle;

use tsrs_core::json::{Value, unmarshal};

use super::{base_name, is_file, is_sample, is_test_path, is_type_script, read, with_slashes};

const YARN_ITSELF: &str = ".yarn";

fn walk_folder(folder: &str, found: &mut Vec<String>) {
	for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
		let name = entry.file_name().to_string_lossy().into_owned();
		let path = format!("{folder}/{name}");
		if name == "node_modules" || name == ".git" || name == YARN_ITSELF {
			continue;
		}
		if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
			walk_folder(&path, found);
		} else if name.contains('.') {
			found.push(path);
		}
	}
}

fn known_to_git(root: &str, which: &str) -> Option<Vec<String>> {
	let listed = Command::new("git")
		.args(["ls-files", which, "--exclude-standard", "-z"])
		.current_dir(root)
		.stdin(Stdio::null())
		.stderr(Stdio::null())
		.output();
	let output = listed.ok().filter(|output| output.status.success())?;
	let files = String::from_utf8_lossy(&output.stdout);
	let is_own = |file: &&str| !file.is_empty() && !file.split('/').any(|folder| folder == YARN_ITSELF);
	Some(files.split('\0').filter(is_own).map(|file| format!("{root}/{file}")).collect())
}

pub fn configs_among(files: &[String]) -> Vec<String> {
	let is_config = |file: &&String| base_name(file) == "tsconfig.json" && is_file(file);
	let mut configs: Vec<String> = files.iter().filter(is_config).cloned().collect();
	configs.sort_by(|a, b| b.split('/').count().cmp(&a.split('/').count()).then_with(|| a.cmp(b)));
	configs
}

pub fn tests_among(root: &str, files: &[String]) -> Vec<String> {
	let is_checked_test = |file: &&String| {
		let path = file.strip_prefix(root).unwrap_or(file);
		is_type_script(file) && is_test_path(path) && !is_sample(path) && is_file(file)
	};
	files.iter().filter(is_checked_test).cloned().collect()
}

pub struct Listing {
	pub root: String,
	tracked: Option<Vec<String>>,
	untracked: JoinHandle<Option<Vec<String>>>,
}

impl Listing {
	pub fn start(folder: &str) -> Listing {
		let root = std::fs::canonicalize(folder).map_or_else(|_| folder.to_owned(), |path| with_slashes(&path));
		let same_root = root.clone();
		let untracked = std::thread::spawn(move || known_to_git(&same_root, "-o"));
		Listing { tracked: known_to_git(&root, "-c"), root, untracked }
	}

	pub fn tracked(&self) -> &[String] {
		self.tracked.as_deref().unwrap_or_default()
	}

	pub fn finish(self) -> Vec<String> {
		let untracked = self.untracked.join().expect("a panic ends the program");
		if let (Some(files), Some(tracked)) = (untracked, self.tracked) {
			return [files, tracked].concat();
		}
		let mut found = Vec::new();
		walk_folder(&self.root, &mut found);
		found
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
	let is_marked_private = matches!(fields.get("private"), Some(Value::Bool(true)));
	let can_be_published = ["files", "publishConfig"].into_iter().any(|field| fields.get(field).is_some());
	(name, is_extension || (is_marked_private && !can_be_published))
}
