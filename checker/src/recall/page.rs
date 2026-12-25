use rustc_hash::FxHashMap;
use tsrs_ast::SourceFile;
use tsrs_checker::Program as Checked;
use tsrs_compiler::Program;
use tsrs_core::P;
use tsrs_module::ResolvedModule;

use super::bytes::Writer;
use super::table::Table;
use crate::disk::print_of;
use crate::workspace::is_outside;

pub struct Page {
	content: u128,
	pub table: Option<Table>,
}

pub type Pages = FxHashMap<P<SourceFile>, Page>;

pub struct Loaded {
	pub file: P<SourceFile>,
	pub content: u128,
	pub imported: Vec<(&'static str, P<SourceFile>)>,
}

impl Page {
	pub fn of(file: P<SourceFile>) -> Page {
		let source = file.get();
		let mut print = Writer::default();
		print.text(source.file_name());
		print.fixed(print_of(source.text()).to_le_bytes());
		if source.span_map().is_some() {
			print.fixed(print_of(source.original_text()).to_le_bytes());
			print.text(source.content_mapper_transform_identity());
		}
		let is_own = !is_outside(source.file_name());
		Page { content: print.print(), table: is_own.then(|| Table::of(file)) }
	}
}

pub fn load(program: &Program, file: P<SourceFile>, pages: &Pages) -> Loaded {
	let path = file.get().path();
	let mut print = Writer::default();
	print.fixed(pages[&file].content.to_le_bytes());
	print.text(&format!("{:?}", program.get_source_file_meta_data(path)));
	let modules = program.get_resolved_modules().get(path);
	let mut modules: Vec<(&'static str, u64, P<ResolvedModule>)> =
		modules.into_iter().flatten().map(|(key, module)| (key.name(), key.mode.0 as u64, *module)).collect();
	modules.sort_unstable_by_key(|&(name, mode, _)| (name, mode));
	for (name, mode, module) in &modules {
		print.text(name);
		print.number(*mode);
		print.text(module.get().resolved_file_name);
		print.text(module.get().alternate_result);
	}
	let found = modules.iter().map(|(name, _, module)| (*name, module.get().resolved_file_name));
	let own = found.filter(|(_, target)| !target.is_empty() && !is_outside(target));
	let imported =
		own.filter_map(|(name, target)| Some((name, Checked::get_source_file_for_resolved_module(program, target)?)));
	Loaded { file, content: print.print(), imported: imported.collect() }
}
