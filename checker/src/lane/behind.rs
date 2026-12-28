use std::rc::Rc;

use tsrs_ast::Kind;

use super::handing::argument_for;
use super::origins::declaration_around;
use super::proof::{About, Proof};
use super::{Definition, Lane, SEARCH_DEPTH};
use crate::facts::Set;
use crate::syntax::*;

const MOST_BEHIND_A_VALUE: usize = 2_000;

fn list_taken_apart(element: N) -> Option<N> {
	let is_listed = element.parent().is_some_and(|pattern| is(pattern, Kind::ArrayBindingPattern));
	declaration_around(element).filter(|&around| is_listed && is(around, Kind::Parameter))
}

fn is_filled_elsewhere(declaration: N, proof: Proof) -> bool {
	match declaration.kind() {
		Kind::PropertyAssignment | Kind::ShorthandPropertyAssignment => true,
		Kind::PropertyDeclaration => {
			declaration.initializer().is_none() || !has_modifier(declaration, Kind::ReadonlyKeyword)
		}
		Kind::Parameter | Kind::PropertySignature => {
			declaration.initializer().is_none() || proof.is_inside() || proof.against_null
		}
		Kind::MethodSignature | Kind::MethodDeclaration => proof.about == About::Results,
		_ => false,
	}
}

pub(super) struct Handed {
	pub(super) argument: N,
	pub(super) parameter: N,
	pub(super) proof: Proof,
}

#[derive(Default)]
pub struct Origins {
	pub definitions: Vec<Definition>,
	pub packages: Vec<&'static str>,
}

#[derive(Default)]
struct Behind {
	found: Origins,
	handed: Vec<Handed>,
	calls: Vec<N>,
	seen: Set<(N, Proof, Vec<N>)>,
}

impl Behind {
	fn enter(&mut self, call: N) -> Vec<N> {
		let before = self.calls.clone();
		if before.len() < SEARCH_DEPTH && !before.contains(&call) && self.seen.len() < MOST_BEHIND_A_VALUE {
			self.calls.push(call);
		} else {
			self.calls.clear();
		}
		before
	}
}

impl Lane {
	fn argument_handed(&mut self, calls: &[N], parameter: N) -> Option<(usize, N)> {
		let (function, _) = place_among_parameters(parameter)?;
		let at = calls.iter().rposition(|&call| self.body_behind(call) == Some(function))?;
		Some((at, argument_for(calls[at], function, parameter)?))
	}

	fn follow_argument(&mut self, name: N, proof: Proof, behind: &mut Behind) -> bool {
		if behind.calls.is_empty() || !(proof.is_inside() || self.is_declared_as_present(name, proof)) {
			return false;
		}
		let Some(only) = self.value_at(name) else { return false };
		let Some((at, argument)) = self.argument_handed(&behind.calls, only.node) else { return false };
		behind.handed.push(Handed { argument, parameter: only.node, proof });
		let inner = behind.calls.split_off(at);
		self.collect_behind(argument, proof, behind);
		behind.calls.truncate(at);
		behind.calls.extend(inner);
		true
	}

	fn collect_behind(&mut self, value: N, proof: Proof, behind: &mut Behind) {
		let bare = layers_of(value).last().unwrap_or(value);
		if proof.about == About::Holder || !behind.seen.insert((bare, proof, behind.calls.clone())) {
			return;
		}
		if !proof.is_inside() && self.is_checked_here(bare, proof) {
			return;
		}
		let is_name = is(bare, Kind::Identifier);
		if is_name && self.follow_argument(bare, proof, behind) {
			return;
		}
		let is_open = proof.is_inside() || self.is_declared_as_present(bare, proof) && !self.has_fallback(bare, proof);
		let read = if is_open { self.definitions_read(bare) } else { &[] };
		if is_open && !proof.is_inside() {
			behind.found.packages.extend(self.package_behind(bare));
		}
		let named = if is_name { self.value_at(bare) } else { None };
		let mut all = named.map_or(Vec::new(), |only| self.front_of_setter(only.node).before);
		for definition in read.iter().filter(|definition| is_filled_elsewhere(definition.node, proof)) {
			all.push(*definition);
			all.extend(self.parameters_before(definition.node));
		}
		for definition in all {
			let is_open = !proof.is_inside() && self.is_left_to_callers(definition.node, proof);
			behind.found.definitions.push(definition.about(if is_open { proof.on(About::Told) } else { proof }));
		}
		behind.found.definitions.extend(self.context_read_by(bare).map(|context| context.about(proof)));
		let taken_apart = named.and_then(|only| list_taken_apart(only.node)).and_then(|list| self.definition_of(list));
		behind.found.definitions.extend(taken_apart.map(|list| list.about(proof.on(About::Items))));
		let values = self.values_behind(bare, proof);
		let is_entered = is_call(bare) && self.body_behind(bare).is_some();
		let before = is_entered.then(|| behind.enter(bare));
		for (value, of) in values {
			self.collect_behind(value, proof.on(of), behind);
		}
		if let Some(before) = before {
			behind.calls = before;
		}
	}

	fn has_fallback(&mut self, name: N, proof: Proof) -> bool {
		!proof.against_null
			&& self
				.definitions_at(name)
				.iter()
				.any(|definition| is(definition.node, Kind::BindingElement) && definition.node.initializer().is_some())
	}

	fn behind(&mut self, value: N, proof: Proof) -> Behind {
		let mut behind = Behind::default();
		let proof = if proof.about == About::Told { proof.on(About::Value) } else { proof };
		self.collect_behind(value, proof, &mut behind);
		behind
	}

	pub fn origins_of(&mut self, value: N, proof: Proof) -> Rc<Origins> {
		if let Some(known) = self.origins.get(&(value, proof)) {
			return Rc::clone(known);
		}
		let found = Rc::new(self.behind(value, proof).found);
		self.origins.insert((value, proof), Rc::clone(&found));
		found
	}

	pub(super) fn handed_to(&mut self, call: N, proof: Proof) -> Vec<Handed> {
		let mut handed = self.behind(call, proof).handed;
		handed.retain(|handed| call.arguments().contains(&handed.argument));
		handed
	}
}
