use tsrs_ast::{Kind, Symbol, SymbolFlags, get_source_file_of_node};
use tsrs_core::P;

use super::Lane;
use crate::syntax::*;
use crate::workspace::{is_bundled, package_of};

const PLATFORMS: [&str; 2] = ["@types/node", "bun-types"];

fn files_declaring(symbol: P<Symbol>) -> impl Iterator<Item = &'static str> {
	let files = symbol.declarations().iter().filter_map(|&declaration| get_source_file_of_node(declaration));
	files.map(|file| file.get().file_name())
}

pub(super) fn package_declaring(property: P<Symbol>) -> Option<&'static str> {
	files_declaring(property).find_map(package_of)
}

pub(super) fn is_built_in(symbol: P<Symbol>) -> bool {
	files_declaring(symbol).any(is_bundled)
}

pub(super) fn is_function_of_platform(property: P<Symbol>) -> bool {
	property.flags().intersects(SymbolFlags::Method)
		&& (is_built_in(property) || package_declaring(property).is_some_and(|package| PLATFORMS.contains(&package)))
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
