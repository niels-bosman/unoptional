use tsrs_ast::SourceFile;
use tsrs_checker::SignatureKind;
use tsrs_core::P;

use super::{Definition, Lane, T, parts_of};
use crate::facts::{Key, Set};
use crate::syntax::is_hidden;

const STEPS_INTO_A_TYPE: usize = 6;

impl Lane {
	fn types_held_by(&mut self, t: T, taken: &mut Set<Key>) -> Vec<T> {
		let mut held = parts_of(t).to_vec();
		held.extend(self.arguments_of(t));
		for kind in [SignatureKind::Call, SignatureKind::Construct] {
			for &signature in self.checker.get_signatures_of_type(t, kind) {
				for at in 0..signature.parameters().len() {
					let given = self.checker.get_type_at_position_exported(signature, at);
					taken.extend(self.workspace_types_in(given));
				}
				held.push(self.checker.get_return_type_of_signature(signature));
			}
		}
		for &property in self.checker.get_properties_of_type(t) {
			let is_callable = |definition: &Definition| !is_hidden(definition.node);
			if self.definitions_of_symbol(property).iter().any(is_callable) {
				held.push(self.checker.get_type_of_symbol(property));
			}
		}
		held
	}

	fn follow_exported(&mut self, exported: T, taken: &mut Set<Key>) {
		let mut seen = Set::default();
		let mut level = vec![exported];
		for _ in 0..STEPS_INTO_A_TYPE {
			let fresh: Vec<T> = level.into_iter().filter(|&t| seen.insert(t)).collect();
			level = fresh.into_iter().flat_map(|t| self.types_held_by(t, taken)).collect();
		}
	}

	pub fn types_taken_from_outside(
		&mut self,
		file: P<SourceFile>,
		mut is_offered: impl FnMut(&'static str) -> bool,
	) -> Set<Key> {
		let mut taken = Set::default();
		let Some(module) = file.get().as_node().symbol() else { return taken };
		for exported in self.checker.get_exports_of_module_exported(module) {
			if !is_offered(exported.name()) {
				continue;
			}
			let t = self.checker.get_type_of_symbol(exported);
			self.follow_exported(t, &mut taken);
		}
		taken
	}
}
