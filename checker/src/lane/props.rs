use tsrs_ast::Kind;
use tsrs_checker::{ContextFlags, ObjectFlags, SignatureKind, TypeFlags};

use super::{Lane, T, is_any};
use crate::syntax::*;

impl Lane {
	fn component_and_its_markup(&mut self, attributes: N) -> Option<(T, T)> {
		let opened = attributes.parent()?;
		if text_of(Some(opened.tag_name())).starts_with(|c: char| c.is_ascii_lowercase())
			|| !opened.type_arguments().is_empty()
		{
			return None;
		}
		let component = self.type_at(opened.tag_name());
		if !component.flags().intersects(TypeFlags::Object) {
			return None;
		}
		let made = self.checker.get_signatures_of_type(component, SignatureKind::Construct);
		let offered = if made.is_empty() { self.call_signatures(component) } else { made };
		let element = if is(opened, Kind::JsxOpeningElement) { opened.parent()? } else { opened };
		matches!(offered, [only] if only.type_parameters().is_empty()).then(|| (component, self.type_at(element)))
	}

	pub(super) fn props_expected_by(&mut self, attributes: N) -> Option<T> {
		let component = self.component_and_its_markup(attributes)?;
		if let Some(&known) = self.props.get(&component) {
			return Some(known);
		}
		let props = self.checker.get_contextual_type_exported(attributes, ContextFlags::None)?;
		self.props.insert(component, props);
		Some(props)
	}

	pub(super) fn prop_expected_at(&mut self, value: N) -> Option<T> {
		let attribute = value.parent()?.parent().filter(|&attribute| is(attribute, Kind::JsxAttribute))?;
		let name = attribute.name().filter(|&name| is(name, Kind::Identifier))?.text();
		let props = self.props_expected_by(attribute.parent()?)?;
		if is_any(props) || props.is_union() {
			return None;
		}
		let is_mapped = props.object_flags().intersects(ObjectFlags::Mapped);
		let props = if is_mapped { props } else { self.checker.get_apparent_type_exported(props) };
		self.checker.get_type_of_property_of_contextual_type_exported(props, name)
	}
}
