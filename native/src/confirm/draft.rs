use std::sync::Mutex;

use rustc_hash::FxHashMap;
use tsrs_ast::{ContentMapperSourceFileInfo, SourceFile};
use tsrs_core::P;
use tsrs_spanmap::Kind;

use crate::evidence::Edit;
use crate::facts::Set;

type Blank = (u32, u32);
type Draft = (P<SourceFile>, Vec<Blank>);

#[derive(Default)]
pub struct Drafts {
	copies: Mutex<FxHashMap<Draft, P<SourceFile>>>,
}

fn places_of(file: P<SourceFile>, start: u32, end: u32) -> Vec<Blank> {
	let Some(map) = file.get().span_map() else { return vec![(start, end)] };
	let copies = map.segments().into_iter().filter(|segment| {
		segment.kind == Kind::VERBATIM && segment.original_start <= start && end <= segment.original_end
	});
	copies
		.map(|segment| {
			let from = start - segment.original_start + segment.virtual_start;
			(from, from + end - start)
		})
		.collect()
}

pub fn can_blank(file: P<SourceFile>, edit: &Edit) -> bool {
	!places_of(file, edit.start, edit.end).is_empty()
}

fn copy_with(file: P<SourceFile>, blanks: &[Blank]) -> P<SourceFile> {
	let original = file.get();
	let mut text = original.text().as_bytes().to_vec();
	for &(start, end) in blanks {
		for byte in &mut text[start as usize..end as usize] {
			if !matches!(byte, b'\r' | b'\n') {
				*byte = b' ';
			}
		}
	}
	let text = String::from_utf8_lossy(&text);
	let copy = tsrs_parser::parse_source_file(original.parse_options().clone(), &text, original.script_kind.get());
	if original.span_map().is_some() {
		copy.set_content_mapper_info(ContentMapperSourceFileInfo {
			content_mapper: original.content_mapper(),
			transform_identity: original.content_mapper_transform_identity(),
			parse_options: original.content_mapper_parse_options(),
			virtual_file_name: original.virtual_file_name(),
			original_text: original.original_text(),
			span_map: original.span_map(),
			diagnostic_directives: original.diagnostic_directives(),
			supplemental_source_files: original.supplemental_source_files(),
			canonical_source_file: None,
		});
	}
	tsrs_binder::bind_source_file(copy);
	copy
}

impl Drafts {
	pub fn copy_of(&self, file: P<SourceFile>, edits: &[Edit]) -> P<SourceFile> {
		let places: Set<Blank> = edits.iter().flat_map(|edit| places_of(file, edit.start, edit.end)).collect();
		let mut blanks: Vec<Blank> = places.into_iter().collect();
		blanks.sort_unstable();
		let key = (file, blanks);
		if let Some(&copy) = self.copies.lock().unwrap().get(&key) {
			return copy;
		}
		let copy = copy_with(file, &key.1);
		*self.copies.lock().unwrap().entry(key).or_insert(copy)
	}
}
