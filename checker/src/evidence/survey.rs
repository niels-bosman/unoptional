use rustc_hash::FxHashMap;
use tsrs_ast::{Kind, SourceFile, SymbolFlags};
use tsrs_core::P;

use super::candidates::Candidate;
use super::flows::{overwritten_at, values_flowing_at};
use super::receivers::{DeclaredReceiver, can_be_evidence, receiver_of, styled_receiver_of};
use super::removals::{is_change, is_claim, unset_at};
use super::scene::Scene;
use super::unchecked::name_of_generic;
use crate::facts::{FileId, Key, Set};
use crate::syntax::*;
use crate::workspace::Files;

pub struct Survey {
	pub file: P<SourceFile>,
	pub id: FileId,
	pub is_test: bool,
	pub names: FxHashMap<&'static str, Vec<N>>,
	pub texts: Set<&'static str>,
	pub candidates: Vec<&'static Candidate>,
	pub candidate_nodes: FxHashMap<N, Key>,
	pub loads: Vec<N>,
	pub receivers: Vec<DeclaredReceiver>,
	pub callbacks: Vec<(N, DeclaredReceiver)>,
	pub wrappers: Vec<(N, N)>,
	pub literals: Vec<N>,
	pub flows: Vec<N>,
	pub changes: Vec<N>,
	pub bases: Vec<(N, N)>,
	pub overwrites: Vec<(N, N)>,
	pub type_names: Vec<&'static str>,
	pub typed_values: Vec<&'static str>,
	pub generics: Vec<&'static str>,
	pub type_literals: Vec<N>,
	pub type_queries: Vec<N>,
	pub reexported: Vec<&'static str>,
	pub reflected: Vec<&'static str>,
	pub unset: Vec<&'static str>,
	pub renames: Vec<N>,
	pub specifiers: Vec<N>,
	pub dynamic_imports: Vec<N>,
}

fn is_module_specifier(node: N) -> bool {
	node.parent().is_some_and(|parent| {
		matches!(parent.kind(), Kind::ImportDeclaration | Kind::JSImportDeclaration | Kind::ExportDeclaration)
			&& parent.module_specifier() == Some(node)
	})
}

fn names_a_member(text: N) -> bool {
	text.parent().is_some_and(|parent| {
		is(parent, Kind::ElementAccessExpression)
			|| (is_call(parent) && callee_name(callee_of(parent)) == "get" && parent.arguments().get(1) == Some(&text))
	})
}

fn is_glob(callee: N) -> bool {
	if !is_property_access(callee) {
		return false;
	}
	let owner = callee_of(callee);
	match callee_name(callee) {
		"glob" => is(owner, Kind::MetaProperty),
		"context" => callee_name(owner) == "require",
		_ => false,
	}
}

impl Survey {
	fn collect_rename(&mut self, node: N) {
		let name = match node.kind() {
			Kind::ImportClause | Kind::NamespaceImport | Kind::NamespaceExport | Kind::ImportEqualsDeclaration => {
				node.name()
			}
			Kind::ImportSpecifier | Kind::ExportSpecifier if node.property_name().is_some() => node.name(),
			_ => None,
		};
		self.renames.extend(name.filter(|&name| is(name, Kind::Identifier)));
		if matches!(node.kind(), Kind::ExportSpecifier | Kind::NamespaceExport | Kind::ImportEqualsDeclaration) {
			self.reexported.extend(node.name().map(|name| name.text()));
		}
	}

	fn collect_call(&mut self, call: N) {
		let callee = callee_of(call);
		let loads = is(callee, Kind::ImportKeyword) || callee_name(callee) == "require" || is_glob(callee);
		if loads && is_handwritten(call, self.file) {
			self.dynamic_imports.push(call);
		}
		if let Some(&wrapped) = call.arguments().first()
			&& is_component_wrapper(callee)
		{
			self.wrappers.extend(variable_holding(outermost_layer(call)).map(|variable| (variable, wrapped)));
		}
	}

	fn collect(&mut self, node: N, scene: &Scene) {
		if !self.is_test {
			if let Some(candidate) = scene.candidate_at(node) {
				self.candidate_nodes.insert(node, candidate.key);
				self.candidates.push(Box::leak(Box::new(candidate)));
			}
			if is_function(node) && can_be_evidence(node, scene) {
				let declared = receiver_of(node, scene);
				if declared.declaration.is_some() {
					self.receivers.push(declared);
				} else {
					self.callbacks.push((node, declared));
				}
			}
		}
		if is_styled(node) {
			self.receivers.extend((!self.is_test).then(|| styled_receiver_of(node, scene)));
			self.wrappers.extend(variable_holding(node).zip(styled_base(node)));
		}
		self.generics.extend(name_of_generic(node));
		self.flows.extend(values_flowing_at(node).filter(|&value| is_any_layer_handwritten(value, self.file)));
		self.loads.extend(loaded_specifier(node));
		if is_type_declaration(node) {
			self.type_names.push(name_of(node));
			if node.symbol().is_some_and(|symbol| symbol.flags().intersects(SymbolFlags::Value)) {
				self.typed_values.push(name_of(node));
			}
		} else if is(node, Kind::TypeLiteral) && !is_in_named_type(node) {
			self.type_literals.push(node);
		} else if is(node, Kind::TypeQuery) {
			self.type_queries.push(node);
		}
		self.collect_rename(node);
		self.unset.extend(unset_at(node));
		self.overwrites.extend(overwritten_at(node));
		self.bases.extend(bases_of(node).map(|base| (node, base)));
		if matches!(node.kind(), Kind::ObjectLiteralExpression | Kind::JsxAttributes) {
			self.literals.push(node);
		} else if is_change(node) || (self.is_test && is_claim(node)) {
			self.changes.push(node);
		} else if is_call(node) {
			self.collect_call(node);
		}
	}

	pub fn of(file: P<SourceFile>, files: &Files, is_test: bool) -> Survey {
		let id = files.id(file);
		let scene = Scene { files, file, id };
		let mut survey = Survey {
			file,
			id,
			is_test,
			names: FxHashMap::default(),
			texts: Set::default(),
			candidates: Vec::new(),
			candidate_nodes: FxHashMap::default(),
			loads: Vec::new(),
			receivers: Vec::new(),
			callbacks: Vec::new(),
			wrappers: Vec::new(),
			literals: Vec::new(),
			flows: Vec::new(),
			changes: Vec::new(),
			bases: Vec::new(),
			overwrites: Vec::new(),
			type_names: Vec::new(),
			typed_values: Vec::new(),
			generics: Vec::new(),
			type_literals: Vec::new(),
			type_queries: Vec::new(),
			reexported: Vec::new(),
			reflected: Vec::new(),
			unset: Vec::new(),
			renames: Vec::new(),
			specifiers: Vec::new(),
			dynamic_imports: Vec::new(),
		};
		walk(file.get().as_node(), &mut |node| match node.kind() {
			Kind::Identifier | Kind::PrivateIdentifier => survey.names.entry(node.text()).or_default().push(node),
			Kind::StringLiteral | Kind::NoSubstitutionTemplateLiteral => {
				survey.texts.insert(node.text());
				survey.reflected.extend(names_a_member(node).then_some(node.text()));
				if is_module_specifier(node) {
					survey.specifiers.push(node);
				}
			}
			_ => survey.collect(node, &scene),
		});
		survey
	}

	pub fn statement_at(&self, position: u32) -> usize {
		statement_at(self.file, position)
	}

	pub fn key(&self, node: N) -> Key {
		key_in(self.id, node)
	}
}
