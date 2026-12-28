use std::thread::JoinHandle;

use crate::cache::{Cache, Notes};
use crate::confirm::{Checked, Confirm};
use crate::crew::{Crew, claim};
use crate::disk::seen;
use crate::evidence::{Judgement, Verdict, investigate};
use crate::facts::{Key, Set};
use crate::finding::{Answer, Checks, Finding, Status, suppress};
use crate::fix::fix;
use crate::loading::Loader;
use crate::protocol::Settings;
use crate::recall::Store;
use crate::skipped::{ConfigProblem, Skipped};
use crate::threads::both;
use crate::tried::Tried;
use crate::workspace::{
	Listing, Workspace, World, configs_among, is_declaration_file, is_outside, real_path, relative, resolve,
	tests_among, watch_git,
};

fn existing(root: &str, given: &[String]) -> Result<Vec<String>, String> {
	let paths: Vec<String> = given.iter().map(|path| resolve(root, path)).collect();
	let missing: Vec<&str> =
		paths.iter().filter(|path| std::fs::metadata(path).is_err()).map(|path| relative(root, path)).collect();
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

fn open_crew(settings: &Settings, store: impl FnOnce() -> Option<Store>) -> Result<(Crew, Vec<ConfigProblem>), String> {
	let listing = Listing::start(&settings.root);
	let root = listing.root.clone();
	let given = existing(&root, &settings.configs)?;
	let tracked = if given.is_empty() { configs_among(listing.tracked()) } else { given };
	let tests = tests_among(&root, listing.tracked());
	let load = |configs: &[String], tests: &[String]| {
		let loader = Loader::new(&root);
		let (listed, problems) = loader.list(configs, tests);
		loader.load(&listed).map(|projects| (projects, problems))
	};
	let look_around = || {
		let files = listing.finish();
		let configs = if settings.configs.is_empty() { configs_among(&files.files) } else { tracked.clone() };
		let tests = tests_among(&root, &files.files);
		let workspace = Workspace::new(root.clone(), files);
		(configs, tests, workspace)
	};
	let ((configs, all_tests, workspace), mut opened) = both(look_around, || load(&tracked, &tests));
	let listed = opened.iter().flat_map(|(projects, _)| projects).flat_map(|project| &project.listed);
	let known: Set<&String> = listed.chain(&tests).collect();
	if configs != tracked || !all_tests.iter().all(|test| known.contains(test)) {
		opened = load(&configs, &all_tests);
	}
	let (projects, problems) = opened?;
	let loaded = projects.iter().flat_map(|project| project.program.source_files().iter().copied());
	let (world, claimed) = both(|| World::new(workspace, loaded), || claim(&projects));
	Ok((Crew::new(world, projects.into_iter().zip(claimed).collect(), settings.memory, store()), problems))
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

pub fn is_covered(file: &str, paths: &[String]) -> bool {
	paths.is_empty() || paths.iter().any(|path| is_within(file, path))
}

fn mark(findings: &mut [Finding], settings: &Settings, root: &str, paths: &[String]) {
	suppress(findings, &settings.suppressions);
	for finding in findings {
		let file = resolve(root, &finding.file);
		if !is_covered(&file, paths) && finding.status != Status::Suppressed {
			finding.status = Status::Elsewhere;
		}
	}
}

fn known_findings(settings: &Settings, cache: &Cache, root: &str) -> Option<Result<Answer, String>> {
	let known = cache.known()?;
	let loaded = known.loaded();
	let files = count_own(loaded.iter().map(String::as_str));
	let (mut findings, tried) = (known.findings, known.tried);
	let paths = covered_paths(root, &settings.paths, || loaded.iter().map(String::as_str));
	if let Ok(paths) = &paths {
		mark(&mut findings, settings, root, paths);
		if !tried.covers(&findings) {
			return None;
		}
		tried.mark(&mut findings);
	}
	let answer = paths.map(|paths| {
		findings.retain(|finding| finding.status != Status::Elsewhere);
		let skipped = known.skipped.within(|file| is_covered(&resolve(root, file), &paths));
		Answer { findings, files, checks: Checks::default(), skipped }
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

pub fn check(settings: &Settings) -> Result<Answer, String> {
	let root = real_path(&settings.root);
	let cache = settings.uses_cache.then(|| Cache::open(settings, &root)).flatten();
	if let Some(answer) = cache.as_ref().and_then(|cache| known_findings(settings, cache, &root)) {
		return answer;
	}
	if cache.is_some() {
		seen().watch();
	}
	let opened = std::thread::scope(|scope| {
		let store = scope.spawn(|| cache.as_ref().map(Cache::store));
		open_crew(settings, || store.join().expect("a panic ends the program"))
	});
	let (crew, problems) = opened?;
	let crew: &'static Crew = Box::leak(Box::new(crew));
	if let Some(recall) = &crew.recall {
		std::thread::spawn(|| recall.look());
	}
	let files = crew.world.files;
	let paths = covered_paths(&root, &settings.paths, || files.loaded_ids().map(|file| files.name(file)))?;
	let verdict: &'static Verdict = Box::leak(Box::new(investigate(crew, settings)));
	let notes = cache.as_ref().map(|_| take_notes(crew));
	let confirm = Confirm::new(crew, verdict, Checked::Everything);
	let reported = confirm_all(&confirm, crew, verdict);
	let found: Vec<Finding> = reported.iter().map(|judgement| Finding::describe(judgement, &crew.world)).collect();
	let mut findings = found.clone();
	mark(&mut findings, settings, &root, &paths);
	let tried = Tried::new(&confirm, &reported, &findings);
	tried.mark(&mut findings);
	let skipped = Skipped::describe(&verdict.withheld, problems, &crew.world);
	if let Some((cache, notes)) = cache.zip(notes) {
		cache.save(&found, &tried, &skipped, notes.join().expect("a panic ends the program"));
		if let Some(recall) = &crew.recall {
			cache.save_steps(&recall.store);
		}
	}
	let mut checks = Checks::default();
	if settings.fix && findings.iter().any(|finding| finding.status == Status::Fixable) {
		skipped.refuse_to_fix()?;
		checks = fix(&confirm, settings, &reported, &mut findings, &paths)?;
	}
	findings.retain(|finding| finding.status != Status::Elsewhere);
	let skipped = skipped.within(|file| is_covered(&resolve(&root, file), &paths));
	Ok(Answer { findings, files: count_own(files.loaded_ids().map(|file| files.name(file))), checks, skipped })
}
