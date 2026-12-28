use super::{Lane, T};
use crate::facts::{Key, Set};
use crate::syntax::{N, is_ambient};

impl Lane {
	fn is_declared_outside(&mut self, t: T) -> bool {
		let declared = t.symbol().map_or(&[][..], |symbol| self.definitions_of_symbol(symbol));
		declared.iter().any(|definition| is_ambient(definition.node))
	}

	fn collect_poured(&mut self, given: T, taken: T, wanted: &Set<Key>, found: &mut Vec<(Key, Key)>) {
		let taken = self.workspace_types_in(taken);
		if !taken.iter().any(|key| wanted.contains(key)) || self.is_declared_outside(given) {
			return;
		}
		let given = self.workspace_types_in(given);
		for &to in taken.iter().filter(|key| wanted.contains(key)) {
			let is_kept = given.contains(&to);
			found.extend(given.iter().filter(|from| !(is_kept && taken.contains(from))).map(|&from| (from, to)));
		}
	}

	pub fn types_poured(&mut self, value: N, wanted: &Set<Key>) -> Vec<(Key, Key)> {
		let Some(expected) = self.expected_at(value) else { return Vec::new() };
		let actual = self.type_at(value);
		let mut found = Vec::new();
		self.collect_poured(actual, expected, wanted, &mut found);
		let (mut own, mut callers) = (Vec::new(), Vec::new());
		self.signatures_in(actual, &mut own);
		self.signatures_in(expected, &mut callers);
		for (own, caller) in own.into_iter().zip(callers) {
			for at in 0..own.parameters().len().min(caller.parameters().len()) {
				let given = self.checker.get_type_at_position_exported(caller, at);
				let taken = self.checker.get_type_at_position_exported(own, at);
				self.collect_poured(given, taken, wanted, &mut found);
			}
		}
		found
	}
}
