use crate::confirm::Confirm;
use crate::crew::Crew;
use crate::evidence::{Judgement, Verdict, investigate};
use crate::facts::{Key, Set};
use crate::finding::{Finding, Status, suppress};
use crate::fix::apply_fixes;
use crate::loading::open_projects;
use crate::protocol::Settings;
use crate::workspace::{Workspace, World};

fn open_crew(settings: &Settings) -> Result<Crew, String> {
	let workspace = Workspace::open(&settings.root);
	let projects = open_projects(&workspace, &settings.configs, settings.runs_external_code)?;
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
	let verdict: &'static Verdict = Box::leak(Box::new(investigate(crew, settings.schemas)));
	let confirm = Confirm::new(crew, verdict);
	let reported = confirm.confirm(&verdict.judgements.iter().collect::<Vec<_>>());
	let mut findings: Vec<Finding> =
		reported.iter().map(|judgement| Finding::describe(judgement, &crew.world)).collect();
	suppress(&mut findings, &settings.suppressions);
	if settings.fix {
		fix(&confirm, crew, &reported, &mut findings)?;
	}
	Ok(findings)
}
