use tsrs_ast::{Kind, Symbol, SymbolFlags, get_source_file_of_node};
use tsrs_core::P;

use super::Lane;
use super::contents::symbols_of;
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
		match value.kind() {
			Kind::PropertyAccessExpression => self.package_giving(value.expression()?, text_of(value.name())),
			Kind::Identifier => {
				let element = self.value_at(value)?.node;
				let pattern = element.parent().filter(|&pattern| is(pattern, Kind::ObjectBindingPattern))?;
				self.package_giving(pattern, text_of(element.property_name().or(element.name())))
			}
			_ => None,
		}
	}

	pub fn package_giving(&mut self, holder: N, name: &str) -> Option<&'static str> {
		let t = self.type_at(holder);
		let t = self.checker.get_non_nullable_type(t);
		let property = self.checker.get_property_of_type(t, name)?;
		if property.declarations().is_empty() {
			return symbols_of(t).find_map(package_declaring);
		}
		package_declaring(property)
	}
}
