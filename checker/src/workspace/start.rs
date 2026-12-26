use rustc_hash::FxHashMap;
use tsrs_vfs::internal::decode_bytes;

use super::git::{answer, command, git, run};
use super::real_path;
use crate::disk::{Texts, go_back_to};

const MAIN_BRANCHES: [&str; 5] = [
	"refs/remotes/origin/HEAD",
	"refs/remotes/origin/main",
	"refs/remotes/origin/master",
	"refs/heads/main",
	"refs/heads/master",
];
const FILE_MODES: [&str; 2] = ["100644", "100755"];
const NO_FILE: &str = "000000";
const SHALLOW: &str = "This clone does not have the whole history. In GitHub Actions, set `fetch-depth: 0` for actions/checkout. Elsewhere, clone without `--depth`.";

pub struct Start {
	pub name: String,
	pub has_changes: bool,
	renamed: FxHashMap<String, String>,
}

impl Start {
	pub fn name_now<'a>(&'a self, file: &'a str) -> &'a str {
		self.renamed.get(file).map_or(file, String::as_str)
	}
}

struct Change {
	before: Option<(String, String)>,
	after: String,
}

fn line(folder: &str, args: &[&str]) -> Option<String> {
	answer(git(folder, args, &[])).ok()
}

fn top_of(root: &str) -> Result<String, String> {
	let top = answer(git(root, &["rev-parse", "--show-toplevel"], &[]));
	top.map(|top| real_path(&top)).map_err(|reason| {
		format!("--new needs a Git repository, because it compares your code with an earlier commit. {reason}")
	})
}

fn commit_of(top: &str, name: &str) -> Option<String> {
	line(top, &["rev-parse", "--verify", "--quiet", &format!("{name}^{{commit}}")])
}

fn main_branch(top: &str) -> Option<String> {
	let target = std::env::var("GITHUB_BASE_REF").ok().filter(|name| !name.is_empty());
	let target = target.map(|name| format!("refs/remotes/origin/{name}"));
	let mut names = target.into_iter().chain(MAIN_BRANCHES.map(str::to_owned));
	let found = names.find(|name| commit_of(top, name).is_some())?;
	line(top, &["rev-parse", "--abbrev-ref", &found])
}

fn without_history(top: &str, otherwise: &str) -> String {
	let is_shallow = line(top, &["rev-parse", "--is-shallow-repository"]).is_some_and(|answer| answer == "true");
	if is_shallow { SHALLOW.to_owned() } else { otherwise.to_owned() }
}

fn find(top: &str, wanted: &str) -> Result<(String, String), String> {
	let Some(head) = commit_of(top, "HEAD") else {
		return Err("--new needs a commit to compare with, and there is none yet.".to_owned());
	};
	let known = if wanted.is_empty() { main_branch(top) } else { Some(wanted.to_owned()) };
	let Some(name) = known else {
		let otherwise = "Name the branch or commit to compare with, as in --new=develop.";
		return Err(format!("--new cannot find the main branch. {}", without_history(top, otherwise)));
	};
	let Some(commit) = commit_of(top, &name) else {
		let otherwise = "Name a branch or commit that is in this repository.";
		return Err(format!("--new cannot find {name}. {}", without_history(top, otherwise)));
	};
	let merged = commit_of(top, "MERGE_HEAD");
	let commits = [commit, head].into_iter().chain(merged).collect::<Vec<_>>();
	let args: Vec<&str> = ["merge-base"].into_iter().chain(commits.iter().map(String::as_str)).collect();
	line(top, &args).map(|start| (name.clone(), start)).ok_or_else(|| {
		let otherwise = "The two have no commit in common.";
		format!("--new cannot find where your code and {name} split. {}", without_history(top, otherwise))
	})
}

fn raw_diff(top: &str, start: &str) -> Result<String, String> {
	let index = answer(git(top, &["rev-parse", "--path-format=absolute", "--git-path", "index"], &[]))?;
	let copy = format!("{index}.{}", std::process::id());
	let ask = |args: &[&str]| answer(run(command(top, args).env("GIT_INDEX_FILE", &copy), &[]));
	let _ = std::fs::copy(index, &copy);
	let changes = ask(&["add", "--intent-to-add", "."]).and_then(|_| {
		let args = ["--raw", "--shortstat", "-z", "--find-renames", "--no-abbrev", "--ignore-submodules=all"];
		ask(&[&["diff"], &args[..], &[start]].concat())
	});
	let _ = std::fs::remove_file(copy);
	changes
}

fn changes_in(diff: &str) -> Vec<Change> {
	let mut parts = diff.split('\0');
	let mut changes = Vec::new();
	while let (Some(facts), Some(path)) = (parts.next(), parts.next()) {
		let facts: Vec<&str> = facts.trim_start_matches(':').split(' ').collect();
		let [mode, _, content, _, kind] = facts[..] else { continue };
		let after = if kind.starts_with('R') { parts.next().unwrap_or(path) } else { path };
		let before = FILE_MODES.contains(&mode).then(|| (path.to_owned(), content.to_owned()));
		if before.is_some() || mode == NO_FILE {
			changes.push(Change { before, after: after.to_owned() });
		}
	}
	changes
}

fn texts_in(mut output: &[u8]) -> Option<Vec<String>> {
	let mut texts = Vec::new();
	while !output.is_empty() {
		let end = output.iter().position(|&byte| byte == b'\n')?;
		let size: usize = std::str::from_utf8(&output[..end]).ok()?.rsplit(' ').next()?.parse().ok()?;
		let text = output.get(end + 1..)?.get(..size)?;
		texts.push(decode_bytes(text.to_vec()));
		output = output.get(end + size + 2..)?;
	}
	Some(texts)
}

fn texts_of(top: &str, changes: &[Change]) -> Option<Texts> {
	let before: Vec<&(String, String)> = changes.iter().filter_map(|change| change.before.as_ref()).collect();
	let wanted: String = before.iter().map(|(_, content)| format!("{content}\n")).collect();
	let output = git(top, &["cat-file", "--batch"], wanted.as_bytes())?;
	let texts = texts_in(&output.stdout).filter(|texts| texts.len() == before.len())?;
	let mut all: Texts = changes.iter().map(|change| (format!("{top}/{}", change.after), None)).collect();
	all.extend(before.iter().zip(texts).map(|((path, _), text)| (format!("{top}/{path}"), Some(text))));
	Some(all)
}

pub fn go_back(root: &str, wanted: &str) -> Result<Start, String> {
	let top = top_of(root)?;
	let (name, start) = find(&top, wanted)?;
	let diff = raw_diff(&top, &start);
	let changes = changes_in(&diff.map_err(|reason| format!("Git cannot say what changed since {name}. {reason}"))?);
	let texts = texts_of(&top, &changes);
	go_back_to(texts.ok_or_else(|| format!("Git cannot read your code as it was at {name}."))?);
	let relative = |path: &str| format!("{top}/{path}").strip_prefix(&format!("{root}/")).map(str::to_owned);
	let renamed = changes.iter().filter_map(|change| {
		let (before, _) = change.before.as_ref()?;
		Some((relative(before)?, relative(&change.after)?))
	});
	Ok(Start { renamed: renamed.collect(), has_changes: !changes.is_empty(), name })
}
