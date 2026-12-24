use tsrs_ast::Kind;

use super::*;

fn without_attributes(maker: N) -> N {
	let configured = Some(maker).filter(|&maker| is_call(maker)).map(callee_of);
	let configured = configured
		.filter(|&callee| is_property_access(callee) && matches!(callee_name(callee), "attrs" | "withConfig"));
	configured.map_or(maker, |callee| without_attributes(callee_of(callee)))
}

fn maker_of(node: N) -> Option<N> {
	let maker = match node.kind() {
		Kind::TaggedTemplateExpression => without_attributes(node.as_tagged_template_expression().tag),
		Kind::CallExpression => without_attributes(callee_of(node)),
		_ => return None,
	};
	let is_maker = (is_call(maker) || is_property_access(maker)) && text_of(Some(callee_of(maker))) == "styled";
	is_maker.then_some(maker)
}

pub fn is_styled(node: N) -> bool {
	maker_of(node).is_some()
}

pub fn styled_base(node: N) -> Option<N> {
	maker_of(node).filter(|&maker| is_call(maker)).and_then(|maker| maker.arguments().first().copied())
}

pub fn is_selector(node: N) -> bool {
	node.parent().is_some_and(|span| {
		is(span, Kind::TemplateSpan)
			&& ancestors(span).nth(1).is_some_and(|tag| is(tag, Kind::TaggedTemplateExpression))
	})
}
