use tsrs_ast::{Kind, Symbol};
use tsrs_checker::{ObjectFlags, Signature, SignatureKind, TypeFlags};
use tsrs_core::P;

use super::{Lane, SEARCH_DEPTH, T, is_any, parts_of};
use crate::facts::{Key, Set};
use crate::syntax::{N, is};

pub(super) fn symbols_of(t: T) -> impl Iterator<Item = P<Symbol>> {
	t.alias().and_then(|alias| alias.symbol()).into_iter().chain(t.symbol())
}

fn is_markup_name(name: &str) -> bool {
	let is_word = |text: &str| text.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_');
	matches!(name, "ComponentPublicInstance" | "FunctionComponent" | "ReactNode")
		|| name.strip_prefix("Define").and_then(|rest| rest.strip_suffix("Component")).is_some_and(is_word)
		|| name.strip_suffix("ExoticComponent").is_some_and(|rest| !rest.is_empty() && is_word(rest))
}

fn is_markup(t: T) -> bool {
	symbols_of(t).any(|symbol| is_markup_name(symbol.name()))
}

impl Lane {
	pub(super) fn arguments_of(&mut self, t: T) -> Vec<T> {
		let is_reference =
			t.flags().intersects(TypeFlags::Object) && t.object_flags().intersects(ObjectFlags::Reference);
		let mut arguments = if is_reference { self.checker.get_type_arguments(t).to_vec() } else { Vec::new() };
		arguments.extend(t.alias().map_or(&[][..], |alias| alias.type_arguments()));
		arguments
	}

	pub(super) fn call_signatures(&mut self, t: T) -> &'static [P<Signature>] {
		self.checker.get_signatures_of_type(t, SignatureKind::Call)
	}

	pub(super) fn made_signatures(&mut self, t: T) -> &'static [P<Signature>] {
		self.checker.get_signatures_of_type(t, SignatureKind::Construct)
	}

	pub(super) fn property_types_of(&mut self, t: T) -> Vec<T> {
		let is_plain = t.flags().intersects(TypeFlags::Object)
			&& t.object_flags().intersects(ObjectFlags::Anonymous | ObjectFlags::ObjectLiteral);
		if !is_plain || !self.call_signatures(t).is_empty() {
			return Vec::new();
		}
		let properties = self.checker.get_properties_of_type(t);
		let mut types: Vec<T> = properties.iter().map(|&property| self.checker.get_type_of_symbol(property)).collect();
		let indexed = self.checker.get_index_infos_of_type_exported(t).iter().map(|info| info.value_type());
		types.extend(indexed.filter(|&value| is_any(value)));
		types
	}

	fn hides_any(&mut self, t: T, depth: usize) -> bool {
		if is_any(t) || depth == 0 {
			return is_any(t);
		}
		if let Some(&known) = self.unchecked[depth].get(&t) {
			return known;
		}
		let answer = !is_markup(t)
			&& (parts_of(t).iter().any(|&part| self.hides_any(part, depth - 1))
				|| self.arguments_of(t).into_iter().any(|part| self.hides_any(part, depth - 1))
				|| self.property_types_of(t).into_iter().any(|part| self.hides_any(part, depth - 1)));
		self.unchecked[depth].insert(t, answer);
		answer
	}

	pub(super) fn is_unchecked(&mut self, t: T) -> bool {
		self.hides_any(t, SEARCH_DEPTH)
	}

	fn collect_symbols(&mut self, t: T, depth: usize, found: &mut Set<P<Symbol>>) {
		if depth == 0 {
			return;
		}
		found.extend(symbols_of(t));
		if t.flags().intersects(TypeFlags::Object) && t.object_flags().intersects(ObjectFlags::Mapped) {
			let fields = self.checker.get_properties_of_type(t).iter().flat_map(|field| field.declarations());
			let objects =
				fields.filter_map(|field| field.parent()).filter(|&around| is(around, Kind::ObjectLiteralExpression));
			found.extend(objects.filter_map(|object| object.symbol()));
		}
		for &part in parts_of(t) {
			self.collect_symbols(part, depth - 1, found);
		}
		for part in self.arguments_of(t) {
			self.collect_symbols(part, depth - 1, found);
		}
	}

	pub fn types_named_at(&mut self, node: N) -> &'static [Key] {
		let t = self.type_at(node);
		self.workspace_types_in(t)
	}

	pub(super) fn workspace_types_in(&mut self, t: T) -> &'static [Key] {
		if let Some(known) = self.workspace_types.get(&t) {
			return known;
		}
		let mut symbols = Set::default();
		self.collect_symbols(t, SEARCH_DEPTH, &mut symbols);
		let mut keys = Set::default();
		for symbol in symbols {
			keys.extend(self.definitions_of_symbol(symbol).iter().map(|definition| definition.key));
		}
		let found: &'static [Key] = keys.into_iter().collect::<Vec<_>>().leak();
		self.workspace_types.insert(t, found);
		found
	}
}
