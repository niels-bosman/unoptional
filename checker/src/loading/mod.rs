mod configs;
mod globals;
mod host;
mod mappers;
mod merge;
mod origins;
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
use crate::threads::{parallel, threads};
use crate::workspace::*;

use configs::{references_of, visit};
use host::{Shared, Texts, create_program, overlay, parse_config};
use mappers::{Mappers, open_mappers};
use merge::merge_programs;
use strays::adopt_stray_tests;

pub struct Planned {
	config: String,
	files: Vec<String>,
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
	runs_external_code: bool,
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
	let base = marshal_string(&format!("./{}", base_name(&listed.config)));
	format!(
		r#"{{"extends":{base},"compilerOptions":{{"strict":true,"strictNullChecks":true,"noUncheckedIndexedAccess":true,"noEmit":true,"composite":false,"incremental":false,"declaration":false,"skipLibCheck":true}}{files}}}"#
	)
}

impl Loader {
	pub fn new(root: &str, runs_external_code: bool) -> Loader {
		let texts = Texts::default();
		let fs = overlay(Arc::clone(&texts));
		Loader { root: root.into(), runs_external_code, shared: Arc::default(), texts, fs }
	}

	fn parse(&self, config: &str) -> Option<P<ParsedCommandLine>> {
		parse_config(config, &self.fs, &self.root, &self.shared, self.runs_external_code)
	}

	pub fn list(&self, configs: &[String], tests: &[String]) -> Vec<Planned> {
		let mut known: FxHashMap<String, Option<P<ParsedCommandLine>>> = FxHashMap::default();
		let mut unknown: Vec<String> = configs.to_vec();
		while !unknown.is_empty() {
			let parsed = parallel(&unknown, threads(), |config| (config.clone(), self.parse(config)));
			known.extend(parsed);
			let found = known.values().flatten().flat_map(|parsed| references_of(*parsed));
			unknown = found.filter(|config| !known.contains_key(config)).collect::<Set<String>>().into_iter().collect();
		}
		let mut seen = Set::default();
		let mut ordered = Vec::new();
		for config in configs {
			visit(config, &known, &mut seen, &mut ordered);
		}
		adopt_stray_tests(tests, &mut ordered);
		merge_programs(ordered)
	}

	pub fn load(&self, listed: &[Planned]) -> Result<Vec<Project>, String> {
		if listed.is_empty() {
			return Err(format!("No tsconfig.json with files found in {}.", self.root));
		}
		let texts = listed.iter().map(|listed| (strict_version_of(&listed.config), strict_text(listed)));
		self.texts.get_or_init(|| texts.collect());
		let mut order: Vec<usize> = (0..listed.len()).collect();
		order.sort_by_key(|&at| Reverse(listed[at].files.len()));
		let mut loaded = parallel(&order, listed.len(), |&at| (at, self.open(&listed[at])));
		loaded.sort_by_key(|(at, _)| *at);
		loaded.into_iter().map(|(_, loaded)| loaded).collect()
	}

	fn open(&self, listed: &Planned) -> Result<Project, String> {
		let name = listed.config.strip_prefix(&format!("{}/", self.root)).unwrap_or(&listed.config);
		let config =
			self.parse(&strict_version_of(&listed.config)).ok_or_else(|| format!("TypeScript cannot open {name}."))?;
		let mappers = if self.runs_external_code { open_mappers(config, &self.fs) } else { None };
		let program = create_program(config, &self.fs, &self.root, &self.shared, mappers.as_ref());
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
		let is_known =
			|file: &P<SourceFile>| is_script(file.get().file_name()) || file.get().file_name().ends_with(".json");
		if !self.runs_external_code && !own.iter().all(is_known) {
			return Err(format!(
				"{name} uses content mappers, which run code from your dependencies. Leave out --no-runExternalCode to allow that."
			));
		}
		if self.runs_external_code {
			let problems = program.get_config_file_parsing_diagnostics();
			if let Some(problem) =
				problems.iter().map(|problem| problem.localize()).find(|text| text.contains("content mapper"))
			{
				return Err(format!("{name}: {problem}"));
			}
		}
		Ok(Project { program, own, declarations, listed: listed.files.clone(), _mappers: mappers })
	}
}
