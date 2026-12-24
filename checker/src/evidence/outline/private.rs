use tsrs_ast::{Kind, NodeFlags};

use super::exposed::hides_its_body;
use super::signature::mentions_any;
use crate::evidence::escapes::is_hidden;
use crate::facts::Set;
use crate::syntax::*;

fn says_its_type(member: N) -> bool {
	if is(member, Kind::PropertyDeclaration) || is(member, Kind::Parameter) {
		return member.type_node().is_some();
	}
	member.function_like_data().is_some_and(|data| data.type_.get().is_some()) && hides_its_body(member)
}

fn can_be_kept_inside(class: N, member: N) -> bool {
	let generics: Vec<&str> = class.type_parameters().iter().map(|&generic| name_of(generic)).collect();
	let depends_on_class = !generics.is_empty() && (!says_its_type(member) || mentions_any(&generics, member));
	!depends_on_class && !contains(member, &|node| is(node, Kind::ThisType))
}

pub(super) fn private_members(class: N) -> Vec<N> {
	if !is(class, Kind::ClassDeclaration) || class.flags().intersects(NodeFlags::JavaScriptFile) {
		return Vec::new();
	}
	let members = class.members().iter().copied();
	let fields = members.clone().filter(|&member| is(member, Kind::Constructor)).flat_map(|member| member.parameters());
	members
		.filter(|member| {
			matches!(
				member.kind(),
				Kind::PropertyDeclaration | Kind::MethodDeclaration | Kind::GetAccessor | Kind::SetAccessor
			)
		})
		.chain(fields.copied())
		.filter(|&member| is_hidden(member) && !name_of(member).is_empty() && can_be_kept_inside(class, member))
		.collect()
}

pub(super) fn private_names(statements: &[N]) -> Set<&'static str> {
	statements.iter().flat_map(|&statement| private_members(statement)).map(name_of).collect()
}
