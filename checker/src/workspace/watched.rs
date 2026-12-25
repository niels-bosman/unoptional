use std::io::Write;
use std::process::{Command, Output, Stdio};

use super::{folder_of, resolve};
use crate::disk::{read_rule, seen};
use crate::facts::Set;
use crate::threads::{parallel, threads};

const RULES: &str = ".gitignore";

struct Contents {
	folders: Vec<String>,
	has_rules: bool,
}

fn git(root: &str, args: &[&str], input: &[u8]) -> Option<Output> {
	let mut git = Command::new("git");
	git.args(args).current_dir(root).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
	let mut child = git.spawn().ok()?;
	let mut stdin = child.stdin.take()?;
	std::thread::scope(|scope| {
		scope.spawn(move || stdin.write_all(input));
		child.wait_with_output().ok()
	})
}

fn lines_of(root: &str, args: &[&str]) -> Vec<String> {
	let output = git(root, args, &[]).filter(|output| output.status.success());
	let text = output.map_or(String::new(), |output| String::from_utf8_lossy(&output.stdout).into_owned());
	text.split(['\n', '\0']).map(str::to_owned).collect()
}

fn contents_of(folder: &str) -> Contents {
	if let Some(listed) = seen().listed.load(folder) {
		return Contents { folders: listed.folders, has_rules: listed.has_rules };
	}
	let mut contents = Contents { folders: Vec::new(), has_rules: false };
	for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
		let name = entry.file_name();
		contents.has_rules |= name == RULES;
		if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
			contents.folders.push(name.to_string_lossy().into_owned());
		}
	}
	contents
}

fn folders_holding(root: &str, files: impl Iterator<Item = &'static str>) -> Set<&'static str> {
	let mut known = Set::default();
	for file in files {
		let mut folder = folder_of(file);
		while folder.len() >= root.len() && known.insert(folder) {
			folder = folder_of(folder);
		}
	}
	known
}

fn watch(folders: &[String]) -> Vec<String> {
	let chunks: Vec<&[String]> = folders.chunks(64).collect();
	let inside = parallel(&chunks, threads().div_ceil(4), |folders| {
		let mut inside = Vec::new();
		for folder in *folders {
			let contents = contents_of(folder);
			seen().walked(folder);
			if contents.has_rules {
				read_rule(&format!("{folder}/{RULES}"));
			}
			let names = contents.folders.iter().filter(|name| !matches!(name.as_str(), ".git" | "node_modules"));
			inside.extend(names.map(|name| format!("{folder}/{name}")));
		}
		inside
	});
	inside.concat()
}

fn ignored_among(root: &str, folders: &[String]) -> Option<Set<String>> {
	let output = git(root, &["check-ignore", "-z", "--stdin"], folders.join("\0").as_bytes())?;
	let answers = output.status.code().is_some_and(|code| code < 2);
	answers.then(|| String::from_utf8_lossy(&output.stdout).split('\0').map(str::to_owned).collect())
}

fn watch_settings(root: &str) {
	let places = lines_of(
		root,
		&[
			"rev-parse",
			"--path-format=absolute",
			"--git-path",
			"index",
			"--git-path",
			"info/exclude",
			"--show-toplevel",
		],
	);
	let origins = lines_of(root, &["config", "--list", "--show-origin", "--name-only", "-z"]);
	let excludes = lines_of(root, &["config", "--type=path", "--get", "core.excludesFile"]);
	let home = std::env::home_dir().map_or(String::new(), |home| super::with_slashes(&home));
	let settings = std::env::var("XDG_CONFIG_HOME").unwrap_or_else(|_| format!("{home}/.config"));
	let origins = origins.iter().filter_map(|origin| origin.strip_prefix("file:")).map(|path| resolve(root, path));
	let usual = [format!("{home}/.gitconfig"), format!("{settings}/git/config"), format!("{settings}/git/ignore")];
	let files = origins.chain(usual).chain(excludes).chain(places.iter().take(2).cloned());
	for file in files.filter(|file| !file.is_empty()).collect::<Set<_>>() {
		read_rule(&file);
	}
	let top = places.get(2).map_or(root, String::as_str);
	let mut above = root;
	while above.len() > top.len() {
		above = folder_of(above);
		read_rule(&format!("{above}/{RULES}"));
	}
}

pub fn watch_git(root: &str, files: impl Iterator<Item = &'static str>) {
	watch_settings(root);
	let mut known: Set<String> = folders_holding(root, files).into_iter().map(str::to_owned).collect();
	let mut folders: Vec<String> = known.iter().cloned().collect();
	while !folders.is_empty() {
		let mut inside = watch(&folders);
		inside.retain(|folder| !known.contains(folder));
		let Some(ignored) = ignored_among(root, &inside) else { return seen().give_up() };
		inside.retain(|folder| !ignored.contains(folder) && known.insert(folder.clone()));
		folders = inside;
	}
}
