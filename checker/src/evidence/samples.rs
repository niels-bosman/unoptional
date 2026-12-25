use tsrs_ast::{Kind, SourceFile};
use tsrs_core::P;

use crate::syntax::*;

fn name_and_comment(function: N, file: P<SourceFile>) -> (&'static str, &'static str) {
	let named = variable_holding(function).unwrap_or(function);
	let statement = ancestors(function).find(|&around| is(around, Kind::VariableStatement));
	let documented = statement.filter(|_| named != function).unwrap_or(function);
	let before = file.get().text().get(offset(documented.pos()) as usize..start_of(documented, file) as usize);
	(name_of(named), before.unwrap_or_default())
}

pub fn is_shown_without_arguments(function: N, file: P<SourceFile>) -> bool {
	let (name, comment) = name_and_comment(function, file);
	!name.is_empty() && comment.contains(&format!("{name}()"))
}

pub fn is_shown_with(argument: &str, function: N, file: P<SourceFile>) -> bool {
	let (name, comment) = name_and_comment(function, file);
	let called = format!("{name}(");
	let calls = comment.split(&called).skip(1);
	!name.is_empty() && calls.filter_map(|call| call.split(')').next()).any(|given| given.contains(argument))
}
