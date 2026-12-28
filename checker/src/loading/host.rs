use std::hash::Hash;
use std::sync::{Arc, OnceLock};

use rustc_hash::FxHashMap;
use tsrs_ast::{Kind, SourceFile, SourceFileParseOptions};
use tsrs_compiler::{CompilerHost, Context, Program, ProgramOptions, get_content_mapped_source_files_with};
use tsrs_contentmapper as contentmapper;
use tsrs_core::collections::SyncMap;
use tsrs_core::{CompilerOptions, P, Tristate, tspath};
use tsrs_module::packagejson::InfoCache;
use tsrs_tsoptions::{ExtendedConfigCache, ExtendedConfigCacheEntry, ParseConfigHost, ParsedCommandLine};
use tsrs_vfs::{FS, bundled, cachedvfs, osvfs, wrapvfs};

use super::configs::follow_base_url;
use super::mappers::{Mapped, Mappers};
use crate::disk;

pub type Texts = Arc<OnceLock<FxHashMap<String, String>>>;

type Parsed = Arc<OnceLock<Option<P<SourceFile>>>>;

#[derive(Default)]
pub struct Shared {
	pub configs: OnceLock<FxHashMap<String, Option<P<ParsedCommandLine>>>>,
	pub mapped: OnceLock<Mapped>,
	files: SyncMap<tspath::Path, Parsed>,
	others: SyncMap<SourceFileParseOptions, Parsed>,
	extended: SyncMap<tspath::Path, P<ExtendedConfigCacheEntry>>,
	package_json: OnceLock<P<InfoCache>>,
}

impl Shared {
	fn package_json_cache(&self, cwd: &str, fs: &dyn FS) -> P<InfoCache> {
		*self
			.package_json
			.get_or_init(|| P::new(tsrs_module::packagejson::new_info_cache(cwd, fs.use_case_sensitive_file_names())))
	}
}

fn is_module_everywhere(file: P<SourceFile>) -> bool {
	let depends_on_settings =
		[Kind::SourceFile, Kind::JsxOpeningElement, Kind::JsxSelfClosingElement, Kind::JsxFragment];
	file.get().external_module_indicator().is_some_and(|proof| !depends_on_settings.contains(&proof.kind()))
}

fn known_or_new<K: Clone + Eq + Hash>(known: &SyncMap<K, Parsed>, key: &K) -> Parsed {
	known.load(key).unwrap_or_else(|| known.load_or_store(key.clone(), Parsed::default()).0)
}

impl ExtendedConfigCache for Shared {
	fn get_extended_config(
		&self,
		file_name: &str,
		path: &tspath::Path,
		stack: &[tspath::Path],
		host: &dyn ParseConfigHost,
	) -> P<ExtendedConfigCacheEntry> {
		if let Some(entry) = self.extended.load(path) {
			return entry;
		}
		let entry = tsrs_tsoptions::parse_extended_config(file_name, path.clone(), stack, host, Some(self));
		self.extended.load_or_store(path.clone(), entry).0
	}
}

struct Host {
	host: Arc<dyn CompilerHost>,
	shared: Arc<Shared>,
	own: Vec<String>,
}

impl CompilerHost for Host {
	fn fs(&self) -> &dyn FS {
		self.host.fs()
	}
	fn default_library_path(&self) -> &str {
		self.host.default_library_path()
	}
	fn get_current_directory(&self) -> &str {
		self.host.get_current_directory()
	}
	fn trace(&self, msg: &'static tsrs_diagnostics::Message, args: &[&dyn std::fmt::Display]) {
		self.host.trace(msg, args);
	}
	fn get_source_file(&self, opts: SourceFileParseOptions) -> Option<P<SourceFile>> {
		let parse = || self.host.get_source_file(opts.clone()).inspect(|&file| tsrs_binder::bind_source_file(file));
		let file = (*known_or_new(&self.shared.files, &opts.path).get_or_init(parse))?;
		let parsed = file.get().parse_options();
		if *parsed == opts || (parsed.file_name == opts.file_name && is_module_everywhere(file)) {
			return Some(file);
		}
		*known_or_new(&self.shared.others, &opts).get_or_init(parse)
	}
	fn get_content_mapped_source_files(
		&self,
		options: SourceFileParseOptions,
		mapper: &contentmapper::Mapper,
	) -> Result<contentmapper::SourceFiles, contentmapper::Error> {
		match self.shared.mapped.get().and_then(|mapped| mapped.get(&options.file_name)) {
			Some((project, mapper)) => {
				get_content_mapped_source_files_with(self.fs(), Some(&**project), options, mapper)
			}
			None => self.host.get_content_mapped_source_files(options, mapper),
		}
	}
	fn content_mapper_project(&self) -> Option<Arc<dyn contentmapper::Project>> {
		self.host.content_mapper_project()
	}
	fn get_resolved_project_reference(&self, file_name: &str, _: tspath::Path) -> Option<P<ParsedCommandLine>> {
		let is_own = self.own.iter().any(|config| config == file_name);
		self.shared.configs.get()?.get(file_name).copied().flatten().filter(|_| !is_own)
	}
}

struct ConfigHost {
	fs: Arc<dyn FS>,
	cwd: String,
}

impl ParseConfigHost for ConfigHost {
	fn fs(&self) -> &dyn FS {
		&*self.fs
	}
	fn get_current_directory(&self) -> &str {
		&self.cwd
	}
}

pub fn overlay(texts: Texts) -> Arc<dyn FS> {
	let made_up = move |path: &str| texts.get().and_then(|texts| texts.get(path)).cloned();
	let (a, b, c, d) = (made_up.clone(), made_up.clone(), made_up.clone(), made_up);
	let fs = wrapvfs::wrap(
		osvfs::fs(),
		wrapvfs::Replacements {
			file_exists: Some(Box::new(move |path| a(path).is_some() || disk::is_file(path))),
			read_file: Some(Box::new(move |path| b(path).or_else(|| disk::read(path)))),
			stat: Some(Box::new(move |path| {
				c(path).map_or_else(
					|| disk::stat(path),
					|source| {
						Some(tsrs_vfs::FileInfo {
							name: path.into(),
							size: i64::try_from(source.len()).unwrap(),
							mode: tsrs_vfs::FileMode::None,
							mod_time: None,
						})
					},
				)
			})),
			realpath: Some(Box::new(move |path| if d(path).is_some() { path.into() } else { disk::real_path(path) })),
			directory_exists: Some(Box::new(disk::is_folder)),
			get_accessible_entries: Some(Box::new(disk::entries)),
			..Default::default()
		},
	);
	Arc::new(bundled::wrap_fs(cachedvfs::from(Arc::new(fs))))
}

pub fn parse_config(path: &str, fs: &Arc<dyn FS>, root: &str, shared: &Arc<Shared>) -> Option<P<ParsedCommandLine>> {
	let host = ConfigHost { fs: Arc::clone(fs), cwd: root.into() };
	let forced = CompilerOptions { run_external_code: Tristate::True, checkers: Some(1), ..Default::default() };
	let (config, _) =
		tsrs_tsoptions::get_parsed_command_line_of_config_file(path, Some(&forced), None, &host, Some(&**shared));
	config.map(follow_base_url).map(P::new)
}

pub fn create_program(
	config: P<ParsedCommandLine>,
	own: &[String],
	fs: &Arc<dyn FS>,
	root: &str,
	shared: &Arc<Shared>,
	mappers: Option<&Mappers>,
) -> &'static Program {
	let cwd = tspath::get_directory_path(config.config_name());
	let package_json = shared.package_json_cache(root, &**fs);
	let host = tsrs_compiler::new_compiler_host(
		&cwd,
		Arc::clone(fs),
		&bundled::default_lib_path(),
		Some(Arc::clone(shared) as Arc<dyn ExtendedConfigCache + Send>),
		None,
		mappers.and_then(|m| m.project.clone()),
	);
	config.file_names_by_path();
	let host = Arc::new(Host { host, shared: Arc::clone(shared), own: own.to_vec() });
	let mut options = ProgramOptions::new(config, host);
	options.use_source_of_project_reference = true;
	options.create_module_resolver = Some(Arc::new(move |mut resolver| {
		resolver.package_json_cache = Some(package_json);
		Box::new(tsrs_module::new_resolver(resolver))
	}));
	tsrs_compiler::new_program(&Context::default(), options).expect("program")
}
