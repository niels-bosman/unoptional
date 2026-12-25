use tsrs_ast::{Kind, NodeFlags};

use super::{Definition, Lane, Proof};
use crate::syntax::*;

const STEPS_BACK: usize = 12;

pub(super) fn variable_around(element: N) -> Option<N> {
	let holder = ancestors(element).find(|&node| {
		!matches!(node.kind(), Kind::BindingElement | Kind::ObjectBindingPattern | Kind::ArrayBindingPattern)
	});
	holder.filter(|&holder| is(holder, Kind::VariableDeclaration))
}

pub(super) fn returned_by(function: N) -> Vec<N> {
	fn collect(node: N, found: &mut Vec<N>) {
		for child in children(node).into_iter().filter(|&child| !is_function(child)) {
			if is(child, Kind::ReturnStatement) { found.extend(child.expression()) } else { collect(child, found) }
		}
	}
	let mut found = Vec::new();
	match function.body() {
		Some(body) if is(body, Kind::Block) => collect(body, &mut found),
		body => found.extend(body),
	}
	found
}

fn assigned_later(variable: N) -> Vec<N> {
	let mut found = Vec::new();
	let is_constant = variable.parent().is_some_and(|list| list.flags().intersects(NodeFlags::Const));
	let scope = ancestors(variable).find(|&around| is_function(around) || is(around, Kind::SourceFile));
	if let Some(scope) = scope.filter(|_| !is_constant) {
		walk(scope, &mut |node| {
			if is(node, Kind::BinaryExpression) {
				let binary = node.as_binary_expression();
				if is(binary.operator_token, Kind::EqualsToken) && callee_name(binary.left) == name_of(variable) {
					found.push(binary.right.get());
				}
			}
		});
	}
	found
}

pub(super) fn values_of(declaration: N) -> Vec<N> {
	let first = declaration.initializer().into_iter();
	let is_variable = is(declaration, Kind::VariableDeclaration);
	first.chain(is_variable.then(|| assigned_later(declaration)).into_iter().flatten()).collect()
}

fn is_filled_elsewhere(declaration: N) -> bool {
	let is_open = matches!(declaration.kind(), Kind::Parameter | Kind::PropertySignature | Kind::PropertyDeclaration);
	is(declaration, Kind::PropertyAssignment) || (is_open && declaration.initializer().is_none())
}

impl Lane {
	pub(super) fn step_back(&mut self, value: N) -> Option<N> {
		match value.kind() {
			Kind::Identifier => {
				let [only] = self.definitions_at(value) else { return None };
				let variable = Some(only.node).filter(|&node| is(node, Kind::VariableDeclaration));
				variable.or_else(|| variable_around(only.node))?.initializer()
			}
			Kind::PropertyAccessExpression
			| Kind::ElementAccessExpression
			| Kind::CallExpression
			| Kind::AwaitExpression
			| Kind::ParenthesizedExpression
			| Kind::NonNullExpression
			| Kind::AsExpression
			| Kind::TypeAssertionExpression
			| Kind::SatisfiesExpression => value.expression(),
			_ => None,
		}
	}

	fn collect_behind(&mut self, value: N, proof: Proof, steps: usize, found: &mut Vec<Definition>) {
		let bare = layers_of(value).last().unwrap_or(value);
		let before = match bare.kind() {
			_ if steps == 0 => return,
			Kind::Identifier => match self.definitions_at(bare) {
				[only] if is(only.node, Kind::VariableDeclaration) => only.node.initializer().into_iter().collect(),
				_ => Vec::new(),
			},
			Kind::AwaitExpression => bare.expression().into_iter().collect(),
			Kind::CallExpression => {
				let declaration = self.signature_of(bare).declaration();
				declaration.filter(|declaration| declaration.body().is_some()).map_or(Vec::new(), returned_by)
			}
			_ => branches_of(bare),
		};
		let has_fallback = proof != Proof::AgainstNull
			&& self
				.definitions_at(bare)
				.iter()
				.any(|definition| is(definition.node, Kind::BindingElement) && definition.node.initializer().is_some());
		if before.is_empty() && !has_fallback && self.is_declared_as_present(bare, proof) {
			let behind = self.definitions_read(bare).iter();
			found.extend(behind.filter(|definition| is_filled_elsewhere(definition.node)));
		}
		for value in before {
			self.collect_behind(value, proof, steps - 1, found);
		}
	}

	pub fn declarations_behind(&mut self, value: N, proof: Proof) -> Vec<Definition> {
		let mut found = Vec::new();
		self.collect_behind(value, proof, STEPS_BACK, &mut found);
		found
	}
}
