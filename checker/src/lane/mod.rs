mod apart;
mod arguments;
mod asked;
mod behind;
mod checks;
mod choices;
mod claims;
mod clones;
mod contents;
mod contexts;
mod copies;
mod definitions;
mod doubt;
mod doubts;
mod expected;
mod exposure;
mod feeds;
mod filled;
mod fronts;
mod guards;
mod handing;
mod holders;
mod holes;
mod inferred;
mod items;
mod later;
mod loopholes;
mod looseness;
mod members;
mod names;
mod offers;
mod origins;
mod packages;
mod passing;
mod poured;
mod precautions;
mod presence;
mod proof;
mod props;
mod results;
mod undone;
mod untyped;

use std::mem::ManuallyDrop;
use std::rc::Rc;

use rustc_hash::FxHashMap;
use tsrs_ast::{Kind, SourceFile, Symbol};
use tsrs_checker::{Checker, ContextFlags, Program, Signature, Type, TypeFlags, new_checker};
use tsrs_core::P;
use tsrs_core::arena::{Region, RegionScope, ScratchScope, enter_thread_arena};

use crate::facts::{Key, Set};
use crate::recall::Place;
use crate::syntax::*;
use crate::workspace::Files;
pub use behind::Origins;
pub use definitions::Definition;
use doubts::Doubts;
pub use filled::Filled;
pub use fronts::Front;
pub use looseness::arrives_unnamed;
use offers::Offers;
pub use offers::Search;
pub use proof::{About, Proof};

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
	doubts: Doubts,
	unchecked: Vec<FxHashMap<T, bool>>,
	workspace_types: FxHashMap<T, &'static [Key]>,
	apart: Vec<FxHashMap<(T, T), &'static [Key]>>,
	filled: Vec<FxHashMap<(T, T), &'static [Filled]>>,
	changing: FxHashMap<(N, usize), bool>,
	clones: FxHashMap<N, Vec<N>>,
	props: FxHashMap<(T, T), T>,
	types_at: FxHashMap<N, T>,
	origins: FxHashMap<(N, Proof), Rc<Origins>>,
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

fn members_of(t: &T) -> &[T] {
	if t.is_union() { parts_of(*t) } else { std::slice::from_ref(t) }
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
			doubts: Doubts::default(),
			unchecked: vec![FxHashMap::default(); SEARCH_DEPTH + 1],
			workspace_types: FxHashMap::default(),
			apart: vec![FxHashMap::default(); SEARCH_DEPTH + 1],
			filled: vec![FxHashMap::default(); SEARCH_DEPTH + 1],
			changing: FxHashMap::default(),
			clones: FxHashMap::default(),
			props: FxHashMap::default(),
			types_at: FxHashMap::default(),
			origins: FxHashMap::default(),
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

	pub(super) fn symbol_at(&mut self, node: N) -> Option<P<Symbol>> {
		self.note(node);
		let shorthand = node.parent().filter(|&parent| is(parent, Kind::ShorthandPropertyAssignment));
		match shorthand {
			Some(parent) => self.checker.get_shorthand_assignment_value_symbol(Some(parent)),
			None => self.checker.get_symbol_at_location_exported(node),
		}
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
