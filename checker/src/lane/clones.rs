use tsrs_ast::Kind;

use super::Lane;
use crate::syntax::*;

fn component_around(attributes: N) -> Option<N> {
	let tag = attributes.parent()?;
	let element = tag.parent().filter(|_| is(tag, Kind::JsxOpeningElement)).unwrap_or(tag);
	let around = ancestors(element).find(|&around| {
		matches!(around.kind(), Kind::JsxElement | Kind::JsxOpeningElement | Kind::JsxSelfClosingElement)
			|| is_function(around)
	})?;
	match around.kind() {
		Kind::JsxElement => Some(around.as_jsx_element().opening_element.tag_name()),
		_ if is_function(around) => None,
		_ => Some(around.tag_name()),
	}
}

fn props_cloned_in(declaration: N) -> Vec<N> {
	let mut found = Vec::new();
	walk(declaration, &mut |node| {
		if is_call(node) && callee_name(callee_of(node)) == "cloneElement" {
			let props = node.arguments().get(1).and_then(|&props| layers_of(props).last());
			found.extend(props.filter(|&props| is(props, Kind::ObjectLiteralExpression)));
		}
	});
	found
}

impl Lane {
	pub fn props_cloned_around(&mut self, attributes: N) -> Vec<N> {
		let Some(tag) = component_around(attributes) else { return Vec::new() };
		let mut found = Vec::new();
		for definition in self.definitions_at(tag) {
			self.note(definition.node);
			found.extend(self.clones.entry(definition.node).or_insert_with(|| props_cloned_in(definition.node)).iter());
		}
		found
	}
}
