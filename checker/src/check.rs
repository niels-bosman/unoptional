use std::thread::JoinHandle;

use crate::before::check_before;
use crate::cache::{Cache, Notes};
use crate::confirm::{Checked, Confirm};
use crate::crew::{Crew, claim};
use crate::disk::{Kind, look_at, seen};
use crate::evidence::{Judgement, Verdict, investigate};
use crate::facts::{Key, Set};
use crate::finding::{Answer, Finding, Status, set_aside};
use crate::fix::apply_fixes;
use crate::loading::Loader;
use crate::protocol::Settings;
use crate::recall::Store;
use crate::threads::both;
use crate::workspace::{
	Listing, Workspace, World, configs_among, is_declaration_file, is_outside, real_path, resolve, tests_among,
	watch_git,
};

fn relative<'a>(root: &str, path: &'a str) -> &'a str {
	path.strip_prefix(root).and_then(|rest| rest.strip_prefix('/')).unwrap_or(path)
}

fn existing(root: &str, given: &[String]) -> Result<Vec<String>, String> {
	let paths: Vec<String> = given.iter().map(|path| resolve(root, path)).collect();
	let missing: Vec<&str> =
		paths.iter().filter(|path| look_at(path).kind == Kind::Missing).map(|path| relative(root, path)).collect();
	if missing.is_empty() { Ok(paths) } else { Err(format!("{} does not exist.", missing.join(", "))) }
}

fn is_within(file: &str, path: &str) -> bool {
	file.strip_prefix(path).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

fn count_own<'a>(loaded: impl Iterator<Item = &'a str>) -> usize {
	loaded.filter(|file| !is_outside(file) && !is_declaration_file(file)).count()
}

fn covered_paths<'a, F: Iterator<Item = &'a str>>(
	root: &str,
	given: &[String],
	loaded: impl Fn() -> F,
) -> Result<Vec<String>, String> {
	let paths: Vec<String> = existing(root, given)?.iter().map(|path| real_path(path)).collect();
	let is_unread = |path: &&String| !loaded().any(|file| is_within(file, path));
	let unread: Vec<&str> = paths.iter().filter(is_unread).map(|path| relative(root, path)).collect();
	if unread.is_empty() {
		Ok(paths)
	} else {
		Err(format!("No tsconfig covers {}, so it was not checked.", unread.join(", ")))
	}
}

fn open_crew(settings: &Settings, store: impl FnOnce() -> Option<Store>) -> Result<Crew, String> {
	let listing = Listing::start(&settings.root);
	let root = listing.root.clone();
	let given = existing(&root, &settings.configs)?;
	let tracked = if given.is_empty() { configs_among(listing.tracked()) } else { given };
	let tests = tests_among(&root, listing.tracked());
	let load = |configs: &[String], tests: &[String]| {
		let loader = Loader::new(&root);
		loader.load(&loader.list(configs, tests))
	};
	let look_around = || {
		let files = listing.finish();
		let configs = if settings.configs.is_empty() { configs_among(&files.files) } else { tracked.clone() };
		let tests = tests_among(&root, &files.files);
		let workspace = Workspace::new(root.clone(), files);
		(configs, tests, workspace)
	};
	let ((configs, all_tests, workspace), mut projects) = both(look_around, || load(&tracked, &tests));
	let listed = projects.iter().flatten().flat_map(|project| &project.listed);
	let known: Set<&String> = listed.chain(&tests).collect();
	if configs != tracked || !all_tests.iter().all(|test| known.contains(test)) {
		projects = load(&configs, &all_tests);
	}
	let projects = projects?;
	let loaded = projects.iter().flat_map(|project| project.program.source_files().iter().copied());
	let (world, claimed) = both(|| World::new(workspace, loaded), || claim(&projects));
	Ok(Crew::new(world, projects.into_iter().zip(claimed).collect(), settings.memory, store()))
}

fn confirm_all(confirm: &Confirm, crew: &'static Crew, verdict: &'static Verdict) -> Vec<&'static Judgement> {
	let is_needed_by_tests = |judgement: &&Judgement| !judgement.needed_at.is_empty();
	let (warned, others): (Vec<_>, Vec<_>) = verdict.judgements.iter().partition(is_needed_by_tests);
	let mut reported = confirm.confirm(&others);
	if !warned.is_empty() {
		reported.extend(Confirm::new(crew, verdict, Checked::EverythingButTests).confirm(&warned));
	}
	let reported: Set<Key> = reported.iter().map(|judgement| judgement.candidate.key).collect();
	verdict.judgements.iter().filter(|judgement| reported.contains(&judgement.candidate.key)).collect()
}

fn fix(
	confirm: &Confirm,
	crew: &Crew,
	reported: &[&'static Judgement],
	findings: &mut [Finding],
) -> Result<(), String> {
	let found = reported.iter().zip(findings.iter());
	let fixable = found.filter(|(_, finding)| finding.status == Status::Fixable);
	let wanted: Vec<&'static Judgement> = fixable.map(|(judgement, _)| *judgement).collect();
	let fixed = if wanted.len() == reported.len() { wanted } else { confirm.confirm(&wanted) };
	apply_fixes(&fixed.iter().map(|judgement| judgement.candidate).collect::<Vec<_>>(), &crew.world)?;
	let fixed: Set<Key> = fixed.iter().map(|judgement| judgement.candidate.key).collect();
	for (judgement, finding) in reported.iter().zip(findings) {
		if finding.status == Status::Fixable {
			let is_fixed = fixed.contains(&judgement.candidate.key);
			finding.status = if is_fixed { Status::Fixed } else { Status::Manual };
		}
	}
	Ok(())
}

fn mark(findings: &mut [Finding], settings: &Settings, root: &str, paths: &[String]) {
	set_aside(findings, &settings.old, &settings.suppressions);
	for finding in findings {
		let file = resolve(root, &finding.file);
		let is_asked = paths.is_empty() || paths.iter().any(|path| is_within(&file, path));
		if !is_asked && finding.status != Status::Suppressed {
			finding.status = Status::Elsewhere;
		}
	}
}

fn known_findings(settings: &Settings, cache: &Cache, root: &str) -> Option<Result<Answer, String>> {
	let known = cache.known()?;
	let loaded = known.loaded();
	let files = count_own(loaded.iter().map(String::as_str));
	let mut findings = known.findings;
	let paths = covered_paths(root, &settings.paths, || loaded.iter().map(String::as_str));
	let answer = paths.map(|paths| {
		mark(&mut findings, settings, root, &paths);
		findings.retain(|finding| finding.status != Status::Elsewhere);
		Answer { findings, files, start: None }
	});
	let has_work = |finding: &Finding| settings.fix && finding.status == Status::Fixable;
	let has_work = answer.as_ref().is_ok_and(|answer| answer.findings.iter().any(has_work));
	(!has_work).then_some(answer)
}

fn take_notes(crew: &'static Crew) -> JoinHandle<Notes> {
	let World { workspace, files, .. } = &crew.world;
	std::thread::spawn(|| {
		if workspace.is_from_git {
			watch_git(&workspace.root, workspace.listed.iter().copied());
		}
		Notes::take(workspace.listing, files.loaded_ids().map(|file| files.name(file)).collect())
	})
}

pub fn check(mut settings: Settings) -> Result<Answer, String> {
	let root = real_path(&settings.root);
	match settings.since.take() {
		Some(since) => check_before(settings, &root, &since),
		None => check_code(&settings, &root),
	}
}

pub fn check_code(settings: &Settings, root: &str) -> Result<Answer, String> {
	let cache = settings.uses_cache.then(|| Cache::open(settings, root)).flatten();
	if let Some(answer) = cache.as_ref().and_then(|cache| known_findings(settings, cache, root)) {
		return answer;
	}
	if cache.is_some() {
		seen().watch();
	}
	let crew = std::thread::scope(|scope| {
		let store = scope.spawn(|| cache.as_ref().map(Cache::store));
		open_crew(settings, || store.join().expect("a panic ends the program"))
	});
	let crew: &'static Crew = Box::leak(Box::new(crew?));
	if let Some(recall) = &crew.recall {
		std::thread::spawn(|| recall.look());
	}
	let files = crew.world.files;
	let paths = covered_paths(root, &settings.paths, || files.loaded_ids().map(|file| files.name(file)))?;
	let verdict: &'static Verdict = Box::leak(Box::new(investigate(crew, settings)));
	let notes = cache.as_ref().map(|_| take_notes(crew));
	let confirm = Confirm::new(crew, verdict, Checked::Everything);
	let reported = confirm_all(&confirm, crew, verdict);
	let mut findings: Vec<Finding> =
		reported.iter().map(|judgement| Finding::describe(judgement, &crew.world)).collect();
	if let Some((cache, notes)) = cache.zip(notes) {
		cache.save(&findings, notes.join().expect("a panic ends the program"));
		if let Some(recall) = &crew.recall {
			cache.save_steps(&recall.store);
		}
	}
	mark(&mut findings, settings, root, &paths);
	if settings.fix {
		fix(&confirm, crew, &reported, &mut findings)?;
	}
	findings.retain(|finding| finding.status != Status::Elsewhere);
	Ok(Answer { findings, files: count_own(files.loaded_ids().map(|file| files.name(file))), start: None })
}
