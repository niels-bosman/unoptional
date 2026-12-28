use rustc_hash::FxHashMap;
use tsrs_scanner::is_identifier_part;

use super::stages::Case;
use crate::facts::{
	FileId, Relation, Set, follow_all, relate, words_in, words_in_code_blocks, words_outside_inline_code,
};
use crate::threads::{parallel, threads};
use crate::workspace::{World, is_sample, is_script};

struct Outsider {
	named: Set<&'static str>,
	called: Set<&'static str>,
	leads_to: Vec<FileId>,
	is_near: bool,
}

fn strings_in(text: &'static str) -> impl Iterator<Item = &'static str> {
	const LONGEST: usize = 200;
	let quoted = text.lines().flat_map(|line| line.split(['\'', '"', '`']).skip(1));
	quoted.filter(|part| !part.is_empty() && part.len() < LONGEST && !part.contains(char::is_whitespace))
}

fn words_shown_in(page: &'static str) -> Set<&'static str> {
	let imports = page.lines().filter(|line| line.starts_with("import ")).flat_map(words_in);
	let shown = page.split('<').skip(1).filter(|rest| rest.starts_with(|first: char| first.is_ascii_uppercase()));
	imports.chain(shown.filter_map(|rest| words_in(rest).next())).collect()
}

fn words_run_by(page: &'static str) -> impl Iterator<Item = &'static str> {
	let scripts = page.split("<script").skip(1).filter_map(|rest| rest.split("</script").next()?.split_once('>'));
	let called = page.split('(').filter(|before| before.ends_with(|last| is_identifier_part(last as u32)));
	scripts.flat_map(|(_, script)| words_in(script)).chain(called.filter_map(|before| words_in(before).last()))
}

impl World {
	fn is_own(&self, specifier: &str) -> bool {
		self.workspace.has_package(specifier) || (specifier.contains('/') && self.workspace.has_module(specifier))
	}

	fn outsider(&self, file: FileId) -> Outsider {
		let (name, text) = (self.files.name(file), self.files.text(file));
		let mut found = Outsider { named: Set::default(), called: Set::default(), leads_to: Vec::new(), is_near: true };
		if name.ends_with(".md") {
			found.named = words_in_code_blocks(text).collect();
		} else if name.ends_with(".mdx") {
			found.named = words_outside_inline_code(text).collect();
			found.called = words_shown_in(text);
		} else if name.ends_with(".html") {
			found.named = words_run_by(text).collect();
			found.called.clone_from(&found.named);
		} else {
			found.named = words_in(text).collect();
			found.called.clone_from(&found.named);
		}
		if is_script(name) {
			let (paths, others): (Vec<&str>, Vec<_>) = strings_in(text).partition(|part| part.starts_with('.'));
			found.is_near = others.into_iter().any(|specifier| self.is_own(specifier));
			found.leads_to = paths.into_iter().filter_map(|path| self.target_by_path(file, path)).collect();
		}
		found
	}
}

impl Case<'_> {
	pub(super) fn record_outsiders(&mut self) {
		self.record_handlers();
		let world = &self.crew.world;
		let files = world.files;
		let is_loaded = |file| self.crew.members.iter().any(|member| member.loaded.contains(&file));
		let is_text = |file| [".md", ".mdx"].iter().any(|ending| files.name(file).ends_with(ending));
		let is_fixture = |file| is_sample(world.workspace.relative(files.name(file)));
		let outside: Vec<FileId> = files
			.ids()
			.filter(|&file| files.is_source(file) && (is_text(file) || !is_fixture(file)) && !is_loaded(file))
			.collect();
		let read = parallel(&outside, threads(), |&file| world.outsider(file));
		let outsiders: FxHashMap<FileId, Outsider> = outside.into_iter().zip(read).collect();
		let mut led_to: Relation<FileId, FileId> = Relation::default();
		for (&file, outsider) in &outsiders {
			for &target in &outsider.leads_to {
				relate(&mut led_to, target, file);
			}
		}
		let near = outsiders.iter().filter(|(_, outsider)| outsider.is_near).map(|(file, _)| *file);
		let inside = led_to.keys().copied().filter(|file| !outsiders.contains_key(file));
		let near = follow_all(near.chain(inside), &led_to);
		for (file, outsider) in outsiders {
			if near.contains(&file) {
				self.ledger.names_used_untyped.extend(outsider.called);
			}
			self.ledger.names_used_outside.extend(outsider.named);
		}
	}
}
