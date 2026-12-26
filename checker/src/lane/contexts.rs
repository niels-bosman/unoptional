use tsrs_ast::Kind;

use super::{Definition, Lane};
use crate::syntax::*;

impl Lane {
	fn context_named(&mut self, name: N) -> Option<Definition> {
		let only = self.value_at(name)?;
		let made = Some(only.node).filter(|&node| is(node, Kind::VariableDeclaration))?.initializer()?;
		(is_call(made) && callee_name(callee_of(made)) == "createContext").then_some(only)
	}

	pub(super) fn context_read_by(&mut self, call: N) -> Option<Definition> {
		let read =
			Some(call).filter(|&call| is_call(call) && matches!(callee_name(callee_of(call)), "use" | "useContext"))?;
		self.context_named(read.arguments().first().copied()?)
	}

	pub fn context_filled_by(&mut self, attributes: N) -> Option<Definition> {
		let tag = attributes.parent().filter(|_| is(attributes, Kind::JsxAttributes))?.tag_name();
		let is_provider = is_property_access(tag) && callee_name(tag) == "Provider";
		self.context_named(if is_provider { callee_of(tag) } else { tag })
	}
}
