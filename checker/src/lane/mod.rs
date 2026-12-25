mod apart;
mod contents;
mod copies;
mod doubt;
mod expected;
mod exposure;
mod inferred;
mod loopholes;
mod looseness;
mod members;
mod origins;
mod presence;

use std::mem::ManuallyDrop;

use rustc_hash::FxHashMap;
use tsrs_ast::{Kind, SourceFile, Symbol, SymbolFlags, get_source_file_of_node};
use tsrs_checker::{Checker, ContextFlags, Program, Signature, Type, TypeFlags, new_checker};
use tsrs_core::P;
use tsrs_core::arena::{Region, RegionScope, ScratchScope, enter_thread_arena};

use crate::facts::{Key, Set};
use crate::recall::Place;
use crate::syntax::*;
use crate::workspace::{Files, is_outside};
pub use doubt::Proof;
pub use looseness::arrives_unnamed;

const SEARCH_DEPTH: usize = 4;
pub const MICROS_BEFORE_NAMES: u64 = 5_000;
pub const MICROS_BEFORE_TYPES: u64 = 40_000;

const FIRST_CHUNK: usize = 1 << 20;

#[derive(Clone, Copy)]
pub struct Definition {
	pub key: Key,
	pub node: N,
}

impl Definition {
	pub fn component(&self) -> Option<Key> {
		matches!(self.node.kind(), Kind::ExportAssignment | Kind::SourceFile).then(|| Key::component(self.key.file))
	}
	pub fn is_file(&self) -> bool {
		is(self.node, Kind::SourceFile)
	}
}

type T = P<Type>;

pub struct Lane {
	checker: ManuallyDrop<Box<Checker>>,
	memory: Region,
	files: &'static Files,
	definitions: FxHashMap<P<Symbol>, &'static [Definition]>,
	present: FxHashMap<(T, TypeFlags), bool>,
	doubted: FxHashMap<(N, Proof), bool>,
	unchecked: Vec<FxHashMap<T, bool>>,
	workspace_types: FxHashMap<T, &'static [Key]>,
	types_at: FxHashMap<N, T>,
	visited: Option<P<SourceFile>>,
	asked: Set<Place>,
}

unsafe impl Send for Lane {}

fn enter(memory: &Region) -> (ScratchScope, RegionScope) {
	let outside_other_lanes = enter_thread_arena();
	(memory.enter_scratch(), outside_other_lanes)
}

impl Drop for Lane {
	fn drop(&mut self) {
		let _scope = enter(&self.memory);
		unsafe { ManuallyDrop::drop(&mut self.checker) };
	}
}

fn is_any(t: T) -> bool {
	t.flags().intersects(TypeFlags::Any)
}

fn parts_of(t: T) -> &'static [T] {
	if t.flags().intersects(TypeFlags::UnionOrIntersection) { t.types() } else { &[] }
}

impl Lane {
	pub fn new(program: &'static dyn Program, files: &'static Files) -> Lane {
		let memory = Region::new_scratch(FIRST_CHUNK);
		let scope = enter(&memory);
		let checker = ManuallyDrop::new(new_checker(program));
		drop(scope);
		Lane {
			checker,
			memory,
			files,
			definitions: FxHashMap::default(),
			present: FxHashMap::default(),
			doubted: FxHashMap::default(),
			unchecked: vec![FxHashMap::default(); SEARCH_DEPTH + 1],
			workspace_types: FxHashMap::default(),
			types_at: FxHashMap::default(),
			visited: None,
			asked: Set::default(),
		}
	}

	pub fn run<R>(&mut self, work: impl FnOnce(&mut Lane) -> R) -> R {
		let _scope = enter(&self.memory);
		work(self)
	}

	pub fn checker(&mut self) -> &mut Checker {
		&mut self.checker
	}

	pub fn forget_nodes(&mut self) {
		self.types_at.clear();
		self.doubted.clear();
	}

	pub fn note_asks<R>(&mut self, visited: P<SourceFile>, work: impl FnOnce(&mut Lane) -> R) -> (R, Set<Place>) {
		self.visited = Some(visited);
		let result = work(self);
		self.visited = None;
		(result, std::mem::take(&mut self.asked))
	}

	fn note(&mut self, node: N) {
		let Some(visited) = self.visited else { return };
		let file = file_of(node);
		if file != visited && !is_outside(file.get().file_name()) {
			let statement = statement_at(file, offset(node.pos()));
			self.asked.insert((self.files.id(file), statement as u32));
		}
	}

	pub(super) fn symbol_at(&mut self, node: N) -> Option<P<Symbol>> {
		self.note(node);
		self.checker.get_symbol_at_location_exported(node)
	}

	pub(super) fn signature_of(&mut self, call: N) -> P<Signature> {
		self.note(call);
		self.checker.get_resolved_signature_exported(call)
	}

	fn definitions_of_symbol(&mut self, symbol: P<Symbol>) -> &'static [Definition] {
		if let Some(known) = self.definitions.get(&symbol) {
			return known;
		}
		let declared = symbol.declarations().iter().filter_map(|&node| {
			let file = get_source_file_of_node(node)?;
			(!is_outside(file.get().file_name())).then(|| Definition { key: key_in(self.files.id(file), node), node })
		});
		let found: &'static [Definition] = declared.collect::<Vec<_>>().leak();
		self.definitions.insert(symbol, found);
		found
	}

	pub fn is_known(&mut self, name: N) -> bool {
		self.symbol_at(name).is_some()
	}

	pub fn definitions_at(&mut self, node: N) -> &'static [Definition] {
		let shorthand = node.parent().filter(|&parent| is(parent, Kind::ShorthandPropertyAssignment));
		let symbol = match shorthand {
			Some(parent) => {
				self.note(node);
				self.checker.get_shorthand_assignment_value_symbol(Some(parent))
			}
			None => self.symbol_at(node),
		};
		let Some(symbol) = symbol else { return &[] };
		let is_alias = symbol.flags().intersects(SymbolFlags::Alias);
		let symbol = if is_alias { self.checker.get_aliased_symbol(symbol) } else { symbol };
		self.definitions_of_symbol(symbol)
	}

	fn type_at(&mut self, node: N) -> T {
		if let Some(&known) = self.types_at.get(&node) {
			return known;
		}
		self.note(node);
		let found = self.checker.get_type_at_location(node);
		self.types_at.insert(node, found);
		found
	}

	fn expected_at(&mut self, node: N) -> Option<T> {
		self.note(node);
		self.checker.get_contextual_type_exported(node, ContextFlags::None)
	}
}
