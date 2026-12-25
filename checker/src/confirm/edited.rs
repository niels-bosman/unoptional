use std::sync::OnceLock;

use rustc_hash::FxHashMap;
use tsrs_ast::{self as ast, Node, SourceFile};
use tsrs_checker::Program as Checked;
use tsrs_compiler::Program;
use tsrs_core::{CompilerOptions, ModuleKind, P, ResolutionMode, tspath::Path};
use tsrs_module::{ModeAwareCache, ResolvedModule};
use tsrs_tsoptions::{ParsedCommandLine, SourceOutputAndProjectReference};

use super::draft::Drafts;
use crate::evidence::Edit;

type Edits = FxHashMap<P<SourceFile>, Vec<Edit>>;

struct Made {
	files: &'static [P<SourceFile>],
	swapped: FxHashMap<Path, P<SourceFile>>,
}

pub struct Edited {
	base: &'static Program,
	drafts: &'static Drafts,
	pub edits: Edits,
	made: OnceLock<Made>,
}

impl Edited {
	pub fn new(base: &'static Program, drafts: &'static Drafts, edits: Edits) -> &'static Edited {
		Box::leak(Box::new(Edited { base, drafts, edits, made: OnceLock::new() }))
	}

	fn made(&self) -> &Made {
		self.made.get_or_init(|| {
			let copies = self.edits.iter().map(|(&file, edits)| (file, self.drafts.copy_of(file, edits)));
			let copies: FxHashMap<P<SourceFile>, P<SourceFile>> = copies.collect();
			let latest = |file: &P<SourceFile>| copies.get(file).copied().unwrap_or(*file);
			let files: Vec<P<SourceFile>> = self.base.source_files().iter().map(latest).collect();
			let swapped = copies.iter().map(|(file, copy)| (file.get().path().clone(), *copy)).collect();
			Made { files: files.leak(), swapped }
		})
	}

	pub fn latest(&self, file: P<SourceFile>) -> P<SourceFile> {
		self.made().swapped.get(file.path()).copied().unwrap_or(file)
	}
}

impl Checked for Edited {
	fn options(&self) -> P<CompilerOptions> {
		self.base.options()
	}
	fn source_files(&self) -> &'static [P<SourceFile>] {
		self.made().files
	}
	fn bind_source_files(&self) {
		Checked::bind_source_files(self.base)
	}
	fn file_exists(&self, name: &str) -> bool {
		Checked::file_exists(self.base, name)
	}
	fn get_source_file(&self, name: &str) -> Option<P<SourceFile>> {
		Checked::get_source_file(self.base, name).map(|f| self.latest(f))
	}
	fn get_source_file_for_resolved_module(&self, name: &str) -> Option<P<SourceFile>> {
		Checked::get_source_file_for_resolved_module(self.base, name).map(|f| self.latest(f))
	}
	fn get_emit_module_format_of_file(&self, file: P<SourceFile>) -> ModuleKind {
		Checked::get_emit_module_format_of_file(self.base, file)
	}
	fn get_emit_syntax_for_usage_location(&self, file: P<SourceFile>, at: P<Node>) -> ResolutionMode {
		Checked::get_emit_syntax_for_usage_location(self.base, file, at)
	}
	fn get_implied_node_format_for_emit(&self, file: P<SourceFile>) -> ModuleKind {
		Checked::get_implied_node_format_for_emit(self.base, file)
	}
	fn get_resolved_module(&self, file: P<SourceFile>, name: &str, mode: ResolutionMode) -> Option<P<ResolvedModule>> {
		Checked::get_resolved_module(self.base, file, name, mode)
	}
	fn get_resolved_modules(&self) -> &FxHashMap<Path, ModeAwareCache<P<ResolvedModule>>> {
		Checked::get_resolved_modules(self.base)
	}
	fn get_packages_map(&self) -> &FxHashMap<String, bool> {
		Checked::get_packages_map(self.base)
	}
	fn get_source_file_meta_data(&self, path: &Path) -> ast::SourceFileMetaData {
		Checked::get_source_file_meta_data(self.base, path)
	}
	fn get_jsx_runtime_import_specifier(&self, path: &Path) -> (String, Option<P<Node>>) {
		Checked::get_jsx_runtime_import_specifier(self.base, path)
	}
	fn get_import_helpers_import_specifier(&self, path: &Path) -> Option<P<Node>> {
		Checked::get_import_helpers_import_specifier(self.base, path)
	}
	fn source_file_may_be_emitted(&self, file: P<SourceFile>, force: bool) -> bool {
		Checked::source_file_may_be_emitted(self.base, file, force)
	}
	fn is_source_file_default_library(&self, path: &Path) -> bool {
		Checked::is_source_file_default_library(self.base, path)
	}
	fn get_project_reference_from_output_dts(&self, path: &Path) -> Option<P<SourceOutputAndProjectReference>> {
		Checked::get_project_reference_from_output_dts(self.base, path)
	}
	fn get_project_reference_from_source(&self, path: &Path) -> Option<P<SourceOutputAndProjectReference>> {
		Checked::get_project_reference_from_source(self.base, path)
	}
	fn get_redirect_for_resolution(&self, file: P<SourceFile>) -> Option<P<ParsedCommandLine>> {
		Checked::get_redirect_for_resolution(self.base, file)
	}
	fn common_source_directory(&self) -> String {
		Checked::common_source_directory(self.base)
	}
	fn use_case_sensitive_file_names(&self) -> bool {
		Checked::use_case_sensitive_file_names(self.base)
	}
	fn get_current_directory(&self) -> String {
		Checked::get_current_directory(self.base)
	}
	fn get_default_resolution_mode_for_file(&self, file: P<SourceFile>) -> ResolutionMode {
		Checked::get_default_resolution_mode_for_file(self.base, file)
	}
	fn get_mode_for_usage_location(&self, file: P<SourceFile>, at: P<Node>) -> ResolutionMode {
		Checked::get_mode_for_usage_location(self.base, file, at)
	}
	fn as_module_specifier_generation_host(&self) -> &dyn tsrs_modulespecifiers::ModuleSpecifierGenerationHost {
		Checked::as_module_specifier_generation_host(self.base)
	}
}
