use tsrs_ast::{self as ast, SourceFile};
use tsrs_core::{P, TextPos};
use tsrs_scanner::get_token_pos_of_node;

use super::*;
use crate::facts::{FileId, Key};

pub fn key_in(file: FileId, node: N) -> Key {
	Key { file, kind: node.kind() as u16, pos: offset(node.pos()), end: end_of(node) }
}

pub fn node_at(file: P<SourceFile>, key: Key) -> Option<N> {
	let mut node = file.get().as_node();
	while key_in(key.file, node) != key {
		let holds = |child: &N| offset(child.pos()) <= key.pos && key.end <= end_of(*child);
		node = children(node).into_iter().find(holds)?;
	}
	Some(node)
}

pub fn file_of(node: N) -> P<SourceFile> {
	ast::get_source_file_of_node(node).expect("every parsed node is in a file")
}

pub fn offset(position: TextPos) -> u32 {
	position.source_offset().unwrap_or(0)
}

pub fn end_of(node: N) -> u32 {
	offset(node.end())
}

pub fn length_of(node: N) -> usize {
	(end_of(node) - offset(node.pos())) as usize
}

pub fn start_of(node: N, file: P<SourceFile>) -> u32 {
	get_token_pos_of_node(node, file, false)
}

pub fn original_position(file: P<SourceFile>, position: u32) -> Option<u32> {
	let Some(map) = file.get().span_map() else { return Some(position) };
	let (original, fidelity) = map.virtual_to_original_position(position);
	(!fidelity.is_none()).then_some(original)
}

pub fn original_start(node: N, file: P<SourceFile>) -> Option<u32> {
	original_position(file, start_of(node, file))
}

pub fn is_handwritten(node: N, file: P<SourceFile>) -> bool {
	file.get().span_map().is_none() || original_start(node, file).is_some()
}

pub fn is_any_layer_handwritten(node: N, file: P<SourceFile>) -> bool {
	file.get().span_map().is_none() || layers_of(node).any(|layer| is_handwritten(layer, file))
}

pub fn statement_at(file: P<SourceFile>, position: u32) -> usize {
	file.get().statements().nodes().partition_point(|statement| end_of(*statement) <= position)
}
