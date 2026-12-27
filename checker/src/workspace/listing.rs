use std::process::{Command, Stdio};
use std::thread::JoinHandle;

use tsrs_core::json::{Value, unmarshal};

use super::{base_name, is_sample, is_test_path, is_type_script, real_path};
use crate::disk::{is_file, print_of_all, read, seen};

const YARN_ITSELF: &str = ".yarn";

fn walk_folder(folder: &str, found: &mut Vec<String>) {
	seen().walked(folder);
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
		is_type_script(file) && is_test_path(path) && !is_sample(path)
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
		let root = real_path(folder);
		let same_root = root.clone();
		let untracked = std::thread::spawn(move || known_to_git(&same_root, "-o"));
		Listing { tracked: known_to_git(&root, "-c"), root, untracked }
	}

	pub fn tracked(&self) -> &[String] {
		self.tracked.as_deref().unwrap_or_default()
	}

	pub fn finish(self) -> Listed {
		let untracked = self.untracked.join().expect("a panic ends the program");
		if let (Some(files), Some(tracked)) = (untracked, self.tracked) {
			return Listed { files: [files, tracked].concat(), is_from_git: true };
		}
		let mut files = Vec::new();
		walk_folder(&self.root, &mut files);
		Listed { files, is_from_git: false }
	}
}

pub struct Listed {
	pub files: Vec<String>,
	pub is_from_git: bool,
}

impl Listed {
	pub fn print(&self) -> u128 {
		let mut files: Vec<&str> = self.files.iter().map(String::as_str).collect();
		files.sort_unstable();
		print_of_all(files)
	}
}

const PUBLISH_FIELDS: [&str; 2] = ["files", "publishConfig"];

#[derive(Default)]
pub struct Manifest {
	pub name: String,
	pub is_private: bool,
	pub publish_fields: Vec<&'static str>,
}

pub(super) fn read_manifest(file: &str) -> Manifest {
	let content = read(file).and_then(|text| unmarshal(&text).ok());
	let Some(Value::Object(fields)) = content else { return Manifest::default() };
	let name = match fields.get("name") {
		Some(Value::String(name)) => name.to_string(),
		_ => String::new(),
	};
	let is_extension = matches!(fields.get("engines"), Some(Value::Object(engines)) if engines.get("vscode").is_some());
	let is_marked_private = matches!(fields.get("private"), Some(Value::Bool(true)));
	let publish_fields: Vec<_> = PUBLISH_FIELDS.into_iter().filter(|field| fields.get(field).is_some()).collect();
	Manifest { name, is_private: is_extension || (is_marked_private && publish_fields.is_empty()), publish_fields }
}
