mod apart;
mod arguments;
mod claims;
mod contents;
mod copies;
mod definitions;
mod doubt;
mod expected;
mod exposure;
mod fronts;
mod holders;
mod holes;
mod inferred;
mod loopholes;
mod looseness;
mod members;
mod offers;
mod origins;
mod presence;
mod props;

use std::mem::ManuallyDrop;

use rustc_hash::FxHashMap;
use tsrs_ast::{Kind, SourceFile, Symbol};
use tsrs_checker::{Checker, ContextFlags, Program, Signature, Type, TypeFlags, new_checker};
use tsrs_core::P;
use tsrs_core::arena::{Region, RegionScope, ScratchScope, enter_thread_arena};

use crate::facts::{Key, Set};
use crate::recall::Place;
use crate::syntax::*;
use crate::workspace::{Files, is_outside};
pub use definitions::Definition;
pub use doubt::Proof;
pub use fronts::Front;
pub use looseness::arrives_unnamed;
use offers::Offers;
pub use offers::Search;

const SEARCH_DEPTH: usize = 4;
pub const MICROS_BEFORE_NAMES: u64 = 5_000;
pub const MICROS_BEFORE_TYPES: u64 = 40_000;

const FIRST_CHUNK: usize = 1 << 20;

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
	apart: Vec<FxHashMap<(T, T), &'static [Key]>>,
	changing: FxHashMap<(N, usize), bool>,
	props: FxHashMap<(T, T), T>,
	types_at: FxHashMap<N, T>,
	checks_fields: bool,
	visited: Option<P<SourceFile>>,
	asked: Set<Place>,
	offers: Offers,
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
		let options = program.options().get();
		Lane {
			checks_fields: options.get_strict_option_value(options.strict_property_initialization),
			checker,
			memory,
			files,
			definitions: FxHashMap::default(),
			present: FxHashMap::default(),
			doubted: FxHashMap::default(),
			unchecked: vec![FxHashMap::default(); SEARCH_DEPTH + 1],
			workspace_types: FxHashMap::default(),
			apart: vec![FxHashMap::default(); SEARCH_DEPTH + 1],
			changing: FxHashMap::default(),
			props: FxHashMap::default(),
			types_at: FxHashMap::default(),
			visited: None,
			asked: Set::default(),
			offers: Offers::default(),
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
		let known = match node.parent()?.kind() {
			Kind::CallExpression | Kind::NewExpression => self.parameter_type_for(node),
			Kind::JsxOpeningElement | Kind::JsxSelfClosingElement => self.props_expected_by(node),
			Kind::JsxExpression => self.prop_expected_at(node),
			_ => None,
		};
		known.or_else(|| self.checker.get_contextual_type_exported(node, ContextFlags::None))
	}
}
