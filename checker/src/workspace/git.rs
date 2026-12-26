use std::io::Write;
use std::process::{Command, Output, Stdio};

const SET_IN_HOOKS: [&str; 3] = ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"];

pub(super) fn run(git: &mut Command, input: &[u8]) -> Option<Output> {
	git.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
	let mut child = git.spawn().ok()?;
	let mut stdin = child.stdin.take()?;
	std::thread::scope(|scope| {
		scope.spawn(move || stdin.write_all(input));
		child.wait_with_output().ok()
	})
}

pub(super) fn command(folder: &str, args: &[&str]) -> Command {
	let mut git = Command::new("git");
	git.args(args).current_dir(folder);
	for name in SET_IN_HOOKS {
		git.env_remove(name);
	}
	git
}

pub(super) fn git(folder: &str, args: &[&str], input: &[u8]) -> Option<Output> {
	run(&mut command(folder, args), input)
}

pub(super) fn answer(output: Option<Output>) -> Result<String, String> {
	let output = output.ok_or("Git is not installed.")?;
	let text = |bytes: &[u8]| String::from_utf8_lossy(bytes).trim_end().to_owned();
	if output.status.success() { Ok(text(&output.stdout)) } else { Err(text(&output.stderr)) }
}
