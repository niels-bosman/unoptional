use std::sync::{Arc, Mutex, OnceLock};

use rustc_hash::FxHashMap;
use tsrs_contentmapper::{
	Error, Host, HostOptions, Mapper, OptionDiagnostic, ProcessSpawner, Project, ProjectSpec, Request,
	TransformResultFiles, new_host_with_options,
};
use tsrs_core::{Locale, P, context::Context, tspath};
use tsrs_tsoptions::ParsedCommandLine;
use tsrs_vfs::FS;

use crate::disk::read;
use crate::workspace::folder_of;

type Answer = Arc<OnceLock<Result<TransformResultFiles, Error>>>;
pub type Mapped = FxHashMap<String, (Arc<dyn Project>, &'static Mapper)>;

const WAITING_THREADS: usize = 8;
const WRITTEN_BY_INSTALLS: [&str; 5] = [
	"bun.lock",
	"node_modules/.package-lock.json",
	"node_modules/.pnpm/lock.yaml",
	"node_modules/.yarn-integrity",
	"node_modules/.yarn-state.yml",
];

struct Ahead {
	project: Arc<dyn Project>,
	answers: Mutex<FxHashMap<String, Answer>>,
}

impl Project for Ahead {
	fn refresh(&self) -> Result<(), Error> {
		self.project.refresh()
	}
	fn identities(&self) -> Result<Vec<String>, Error> {
		self.project.identities()
	}
	fn identity(&self, mapper: &Mapper) -> Result<String, Error> {
		self.project.identity(mapper)
	}
	fn watched_files(&self) -> Result<Vec<String>, Error> {
		self.project.watched_files()
	}
	fn diagnostics(&self) -> Vec<OptionDiagnostic> {
		self.project.diagnostics()
	}
	fn transform(&self, mapper: &Mapper, request: Request<'_>) -> Result<TransformResultFiles, Error> {
		let answer = Arc::clone(self.answers.lock().unwrap().entry(request.file_name.to_owned()).or_default());
		answer.get_or_init(|| self.project.transform(mapper, request)).clone()
	}
	fn close(&self) -> Result<(), Error> {
		self.project.close()
	}
}

#[derive(Clone)]
pub struct Mappers {
	_host: Arc<dyn Host>,
	pub project: Option<Arc<dyn Project>>,
}

impl Mappers {
	pub fn watch(&self, root: &str) {
		let watched = self.project.as_ref().and_then(|project| project.watched_files().ok());
		for file in watched.into_iter().flatten() {
			read(&tspath::normalize_slashes(&file));
		}
		let mut folder = root;
		while !folder.is_empty() {
			for name in WRITTEN_BY_INSTALLS {
				read(&format!("{folder}/{name}"));
			}
			folder = folder_of(folder);
		}
	}
}

fn open(config: &'static ParsedCommandLine) -> Option<Mappers> {
	let options = config.compiler_options().filter(|_| !config.content_mappers().is_empty())?;
	let locale = Locale(options.locale.clone());
	let host = new_host_with_options(&Context::background(), Arc::new(ProcessSpawner), locale, HostOptions::default());
	let project = host.project(ProjectSpec {
		config_file_name: config.config_name().to_string(),
		mappers: config.content_mappers().iter().collect(),
		compiler_options: Some(options),
	});
	let project = project.map(|project| Arc::new(Ahead { project, answers: Mutex::default() }) as Arc<dyn Project>);
	Some(Mappers { _host: host, project })
}

pub fn open_mappers(configs: &[P<ParsedCommandLine>], fs: &Arc<dyn FS>) -> (Vec<Option<Mappers>>, Mapped) {
	let opened: Vec<Option<Mappers>> = configs.iter().map(|config| open(config.get())).collect();
	let mut mapped = Mapped::default();
	for (config, mappers) in configs.iter().map(|config| config.get()).zip(&opened) {
		let Some(project) = mappers.as_ref().and_then(|mappers| mappers.project.as_ref()) else { continue };
		let files = config.file_names().iter().filter(|file| !mapped.contains_key(*file));
		let files = files.filter_map(|file| Some((file, config.get_content_mapper_for_file_name(file)?)));
		let files: Vec<(&String, &Mapper)> = files.collect();
		mapped.extend(files.iter().map(|&(file, mapper)| (file.clone(), (Arc::clone(project), mapper))));
		translate_ahead(project, files, fs);
	}
	(opened, mapped)
}

fn translate_ahead(project: &Arc<dyn Project>, files: Vec<(&'static String, &'static Mapper)>, fs: &Arc<dyn FS>) {
	let files: Arc<Mutex<Vec<_>>> = Arc::new(Mutex::new(files.into_iter().rev().collect()));
	for _ in 0..WAITING_THREADS {
		let (project, files, fs) = (Arc::clone(project), Arc::clone(&files), Arc::clone(fs));
		std::thread::spawn(move || {
			loop {
				let Some((file, mapper)) = files.lock().unwrap().pop() else { return };
				let Some(content) = fs.read_file(file) else { continue };
				let _ = project.transform(mapper, Request { file_name: file, content: &content });
			}
		});
	}
}
