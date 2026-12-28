use tsrs_ast::Kind;

use super::*;

const WINDOWS: [&str; 4] = ["global", "globalThis", "self", "window"];

fn is_window(node: N) -> bool {
	is(node, Kind::Identifier) && WINDOWS.contains(&node.text())
}

pub fn is_put_on_window(value: N) -> bool {
	let value = outermost_layer(value);
	let Some(around) = value.parent() else { return false };
	match around.kind() {
		Kind::PropertyAssignment | Kind::ShorthandPropertyAssignment | Kind::ObjectLiteralExpression => {
			is_put_on_window(around)
		}
		Kind::CallExpression => {
			callee_name(callee_of(around)) == "assign" && around.arguments().first().is_some_and(|&to| is_window(to))
		}
		Kind::BinaryExpression => {
			let binary = around.as_binary_expression();
			is(binary.operator_token, Kind::EqualsToken)
				&& matches!(binary.left.kind(), Kind::PropertyAccessExpression | Kind::ElementAccessExpression)
				&& is_window(callee_of(binary.left))
		}
		_ => false,
	}
}
