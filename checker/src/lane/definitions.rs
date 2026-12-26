use tsrs_ast::{Kind, Symbol, SymbolFlags, get_source_file_of_node};
use tsrs_core::P;

use super::Lane;
use crate::facts::Key;
use crate::syntax::*;
use crate::workspace::is_outside;

#[derive(Clone, Copy)]
pub struct Definition {
	pub key: Key,
	pub node: N,
}

impl Definition {
	pub fn component(&self) -> Option<Key> {
		matches!(self.node.kind(), Kind::ExportAssignment | Kind::SourceFile).then(|| Key::component(self.key.file))
	}
	pub fn is_file(&self) -> bool {
		is(self.node, Kind::SourceFile)
	}
}

impl Lane {
	pub(super) fn definition_of(&self, node: N) -> Option<Definition> {
		let file = get_source_file_of_node(node)?;
		(!is_outside(file.get().file_name())).then(|| Definition { key: key_in(self.files.id(file), node), node })
	}

	pub(super) fn definitions_of_symbol(&mut self, symbol: P<Symbol>) -> &'static [Definition] {
		if let Some(known) = self.definitions.get(&symbol) {
			return known;
		}
		let declared = symbol.declarations().iter().filter_map(|&node| self.definition_of(node));
		let found: &'static [Definition] = declared.collect::<Vec<_>>().leak();
		self.definitions.insert(symbol, found);
		found
	}

	pub fn is_known(&mut self, name: N) -> bool {
		self.symbol_at(name).is_some()
	}

	pub fn definitions_at(&mut self, node: N) -> &'static [Definition] {
		let Some(symbol) = self.symbol_at(node) else { return &[] };
		let is_alias = symbol.flags().intersects(SymbolFlags::Alias);
		let symbol = if is_alias { self.checker.get_aliased_symbol(symbol) } else { symbol };
		self.definitions_of_symbol(symbol)
	}

	pub(super) fn value_at(&mut self, name: N) -> Option<Definition> {
		let is_read = |node: N| !is_type_declaration(node) && !is(node, Kind::SetAccessor);
		let mut values = self.definitions_at(name).iter().filter(|definition| is_read(definition.node));
		values.next().copied().filter(|_| values.next().is_none())
	}
}
