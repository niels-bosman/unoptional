use crate::confirm::Confirm;
use crate::crew::Crew;
use crate::evidence::{Judgement, Verdict, investigate};
use crate::facts::{Key, Set};
use crate::finding::{Finding, Status, suppress};
use crate::fix::apply_fixes;
use crate::loading::Loader;
use crate::protocol::Settings;
use crate::threads::both;
use crate::workspace::{Listing, Workspace, World, configs_among, real_path, resolve, tests_among};

fn existing(root: &str, given: &[String]) -> Result<Vec<String>, String> {
	let paths: Vec<String> = given.iter().map(|path| resolve(root, path)).collect();
	let missing: Vec<&str> = paths
		.iter()
		.filter(|path| std::fs::metadata(path).is_err())
		.map(|path| path.strip_prefix(root).and_then(|rest| rest.strip_prefix('/')).unwrap_or(path))
		.collect();
	if missing.is_empty() { Ok(paths) } else { Err(format!("{} does not exist.", missing.join(", "))) }
}

fn is_within(file: &str, path: &str) -> bool {
	file.strip_prefix(path).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

fn covered_paths(given: &[String], world: &World) -> Result<Vec<String>, String> {
	let paths: Vec<String> = existing(&world.workspace.root, given)?.iter().map(|path| real_path(path)).collect();
	let is_unread = |path: &&String| !world.files.loaded_ids().any(|file| is_within(world.files.name(file), path));
	let unread: Vec<&str> = paths.iter().filter(is_unread).map(|path| world.workspace.relative(path)).collect();
	if unread.is_empty() { Ok(paths) } else { Err(format!("No tsconfig covers {}.", unread.join(", "))) }
}

fn open_crew(settings: &Settings) -> Result<Crew, String> {
	let listing = Listing::start(&settings.root);
	let root = listing.root.clone();
	let given = existing(&root, &settings.configs)?;
	let tracked = if given.is_empty() { configs_among(listing.tracked()) } else { given };
	let tests = tests_among(&root, listing.tracked());
	let load = |configs: &[String], tests: &[String]| {
		let loader = Loader::new(&root, settings.runs_external_code);
		loader.load(&loader.list(configs, tests))
	};
	let look_around = || {
		let files = listing.finish();
		let configs = if settings.configs.is_empty() { configs_among(&files) } else { tracked.clone() };
		(configs, tests_among(&root, &files), Workspace::new(root.clone(), files))
	};
	let ((configs, all_tests, workspace), mut projects) = both(look_around, || load(&tracked, &tests));
	let listed = projects.iter().flatten().flat_map(|project| &project.listed);
	let known: Set<&String> = listed.chain(&tests).collect();
	if configs != tracked || !all_tests.iter().all(|test| known.contains(test)) {
		projects = load(&configs, &all_tests);
	}
	let projects = projects?;
	let loaded = projects.iter().flat_map(|project| project.program.source_files().iter().copied());
	Ok(Crew::new(World::new(workspace, loaded), projects, settings.memory))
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

pub fn check(settings: &Settings) -> Result<Vec<Finding>, String> {
	let crew: &'static Crew = Box::leak(Box::new(open_crew(settings)?));
	let paths = covered_paths(&settings.paths, &crew.world)?;
	let verdict: &'static Verdict = Box::leak(Box::new(investigate(crew, settings.schemas)));
	let confirm = Confirm::new(crew, verdict);
	let reported = confirm.confirm(&verdict.judgements.iter().collect::<Vec<_>>());
	let mut findings: Vec<Finding> =
		reported.iter().map(|judgement| Finding::describe(judgement, &crew.world)).collect();
	suppress(&mut findings, &settings.suppressions);
	for (judgement, finding) in reported.iter().zip(&mut findings) {
		let file = crew.world.files.name(judgement.candidate.key.file);
		let is_asked = paths.is_empty() || paths.iter().any(|path| is_within(file, path));
		if !is_asked && finding.status != Status::Suppressed {
			finding.status = Status::Elsewhere;
		}
	}
	if settings.fix {
		fix(&confirm, crew, &reported, &mut findings)?;
	}
	findings.retain(|finding| finding.status != Status::Elsewhere);
	Ok(findings)
}
