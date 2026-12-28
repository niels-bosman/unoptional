mod configs;
mod globals;
mod host;
mod mappers;
mod merge;
mod origins;
mod problems;
mod strays;

use std::cmp::Reverse;
use std::sync::Arc;

use rustc_hash::FxHashMap;
use tsrs_ast::SourceFile;
use tsrs_compiler::Program;
use tsrs_core::{P, json::marshal_string};
use tsrs_tsoptions::ParsedCommandLine;
use tsrs_vfs::FS;

use crate::facts::Set;
use crate::skipped::ConfigProblem;
use crate::threads::{parallel, threads};
use crate::workspace::*;

use configs::visit;
use host::{Shared, Texts, create_program, overlay, parse_config};
use mappers::{Mappers, open_mappers};
use merge::merge_programs;
use problems::problems_in;
use strays::adopt_stray_tests;

pub struct Planned {
	configs: Vec<String>,
	files: Vec<String>,
	references: Vec<String>,
	is_gathered: bool,
}

pub struct Project {
	pub program: &'static Program,
	pub own: Vec<P<SourceFile>>,
	pub declarations: Vec<P<SourceFile>>,
	pub listed: Vec<String>,
	_mappers: Option<Mappers>,
}

impl Project {
	pub fn targets_of(&self, specifier: &str, from: &str) -> impl Iterator<Item = &'static str> {
		let from = self.program.get_source_file(from);
		let modules = from.and_then(|from| self.program.get_resolved_modules().get(from.get().path()));
		let named = modules.into_iter().flatten().filter(move |(key, _)| key.name() == specifier);
		named.map(|(_, module)| module.get().resolved_file_name)
	}
}

pub struct Loader {
	root: String,
	shared: Arc<Shared>,
	texts: Texts,
	fs: Arc<dyn FS>,
}

fn strict_version_of(config: &str) -> String {
	format!("{}.unoptional.json", config.strip_suffix(".json").unwrap_or(config))
}

fn strict_text(listed: &Planned) -> String {
	let files = if listed.is_gathered {
		let names: Vec<String> = listed.files.iter().map(|file| marshal_string(file)).collect();
		format!(r#","include":[],"files":[{}]"#, names.join(","))
	} else {
		String::new()
	};
	let base = marshal_string(&format!("./{}", base_name(&listed.configs[0])));
	let references: Vec<String> =
		listed.references.iter().map(|config| format!(r#"{{"path":{}}}"#, marshal_string(config))).collect();
	let references = references.join(",");
	format!(
		r#"{{"extends":{base},"references":[{references}],"compilerOptions":{{"strict":true,"strictNullChecks":true,"noUncheckedIndexedAccess":true,"noEmit":true,"composite":false,"incremental":false,"declaration":false,"skipLibCheck":true,"disableSourceOfProjectReferenceRedirect":false}}{files}}}"#
	)
}

impl Loader {
	pub fn new(root: &str) -> Loader {
		let texts = Texts::default();
		let fs = overlay(Arc::clone(&texts));
		Loader { root: root.into(), shared: Arc::default(), texts, fs }
	}

	fn parse(&self, config: &str) -> Option<P<ParsedCommandLine>> {
		parse_config(config, &self.fs, &self.root, &self.shared)
	}

	fn parse_all(&self, configs: &[String]) -> FxHashMap<String, Option<P<ParsedCommandLine>>> {
		let mut known: FxHashMap<String, Option<P<ParsedCommandLine>>> = FxHashMap::default();
		let mut unknown: Vec<String> = configs.to_vec();
		while !unknown.is_empty() {
			let parsed = parallel(&unknown, threads(), |config| (config.clone(), self.parse(config)));
			known.extend(parsed);
			let found = known.values().flatten().flat_map(|parsed| parsed.resolved_project_reference_paths());
			let found: Set<&String> = found.filter(|config| !known.contains_key(*config)).collect();
			unknown = found.into_iter().cloned().collect();
		}
		known
	}

	pub fn list(&self, configs: &[String], tests: &[String]) -> (Vec<Planned>, Vec<ConfigProblem>) {
		let known = self.shared.configs.get_or_init(|| self.parse_all(configs));
		let mut seen = Set::default();
		let mut ordered = Vec::new();
		for config in configs {
			visit(config, known, &mut seen, &mut ordered);
		}
		adopt_stray_tests(tests, &mut ordered);
		let opened = known.iter().filter_map(|(config, parsed)| Some((config, (*parsed)?)));
		(merge_programs(ordered), problems_in(opened, &self.root))
	}

	pub fn load(&self, listed: &[Planned]) -> Result<Vec<Project>, String> {
		if listed.is_empty() {
			return Err(format!(
				"No tsconfig.json with files found in {}. Run it in your TypeScript project.",
				self.root
			));
		}
		let texts = listed.iter().map(|listed| (strict_version_of(&listed.configs[0]), strict_text(listed)));
		self.texts.get_or_init(|| texts.collect());
		let parse = |listed: &Planned| {
			let config = &listed.configs[0];
			let parsed = self.parse(&strict_version_of(config));
			parsed.ok_or_else(|| format!("TypeScript cannot open {}.", relative(&self.root, config)))
		};
		let configs = parallel(listed, listed.len(), parse);
		let configs = configs.into_iter().collect::<Result<Vec<_>, String>>()?;
		let (mappers, mapped) = open_mappers(&configs, &self.fs);
		self.shared.mapped.get_or_init(|| mapped);
		let mut order: Vec<usize> = (0..listed.len()).collect();
		order.sort_by_key(|&at| Reverse(listed[at].files.len()));
		let open = |&at: &usize| (at, self.open(&listed[at], configs[at], mappers[at].clone()));
		let mut loaded = parallel(&order, listed.len(), open);
		loaded.sort_by_key(|(at, _)| *at);
		loaded.into_iter().map(|(_, loaded)| loaded).collect()
	}

	fn open(
		&self,
		listed: &Planned,
		config: P<ParsedCommandLine>,
		mappers: Option<Mappers>,
	) -> Result<Project, String> {
		let program = create_program(config, &listed.configs, &self.fs, &self.root, &self.shared, mappers.as_ref());
		if let Some(mappers) = &mappers {
			mappers.watch(&self.root);
		}
		program.bind_source_files();
		let is_own = |file: &P<SourceFile>| {
			let name = file.get().file_name();
			name.strip_prefix(self.root.as_str()).is_some_and(|rest| rest.starts_with('/'))
				&& !name.contains("/node_modules/")
		};
		let (declarations, own): (Vec<_>, Vec<_>) = program
			.source_files()
			.iter()
			.copied()
			.filter(is_own)
			.partition(|file| is_declaration_file(file.get().file_name()));
		let problems = program.get_config_file_parsing_diagnostics();
		if let Some(problem) =
			problems.iter().map(|problem| problem.localize()).find(|text| text.contains("content mapper"))
		{
			return Err(format!("{}: {problem}", relative(&self.root, &listed.configs[0])));
		}
		Ok(Project { program, own, declarations, listed: listed.files.clone(), _mappers: mappers })
	}
}
