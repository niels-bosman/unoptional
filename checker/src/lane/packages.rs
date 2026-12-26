use tsrs_ast::{Kind, Symbol, get_source_file_of_node};
use tsrs_core::P;

use super::Lane;
use crate::syntax::*;
use crate::workspace::package_of;

fn package_declaring(property: P<Symbol>) -> Option<&'static str> {
	let mut files = property.declarations().iter().filter_map(|&declaration| get_source_file_of_node(declaration));
	files.find_map(|file| package_of(file.get().file_name()))
}

impl Lane {
	pub(super) fn package_behind(&mut self, value: N) -> Option<&'static str> {
		let property = match value.kind() {
			Kind::PropertyAccessExpression => value.name().and_then(|name| self.symbol_at(name)),
			Kind::Identifier => self.value_at(value).and_then(|only| self.property_taken(only.node)),
			_ => None,
		};
		property.and_then(package_declaring)
	}

	pub fn package_spread(&mut self, holder: N, name: &str) -> Option<&'static str> {
		let t = self.type_at(holder);
		self.checker.get_property_of_type(t, name).and_then(package_declaring)
	}
}
