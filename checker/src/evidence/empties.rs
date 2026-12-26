use tsrs_ast::Kind;

use super::candidates::{Candidate, Role};
use super::flows::is_literal_value;
use super::samples::is_shown_with;
use super::scene::{Scene, is_of_any_element};
use crate::lane::Proof;
use crate::syntax::*;

fn emptiness_of(part: N) -> &'static str {
	match part.kind() {
		Kind::UndefinedKeyword => "undefined",
		Kind::LiteralType if is(part.as_literal_type_node().literal, Kind::NullKeyword) => "null",
		_ => "",
	}
}

fn parts_of_annotation(declaration: N) -> &'static [N] {
	let union = declaration.type_node().filter(|&annotation| is(annotation, Kind::UnionType));
	union.map_or(&[], |union| union.as_union_type_node().types().nodes())
}

fn is_needed_here(declaration: N, empty: &str) -> bool {
	let is_parameter = is(declaration, Kind::Parameter);
	let default = if is_parameter { declaration.initializer() } else { None };
	if empty == "null" {
		return default.is_some_and(|value| !is_literal_value(value));
	}
	let mark = if is_parameter { declaration.question_token() } else { declaration.postfix_token() };
	mark.or(default).is_some()
}

fn role_of(declaration: N, empty: &str, scene: &Scene) -> Option<Role> {
	if is(declaration, Kind::PropertySignature) {
		let owners = type_owners(declaration).map(|owner| scene.key(owner)).collect();
		return (!is_of_any_element(declaration)).then_some(Role::Property { owners });
	}
	let function = declaration.parent().filter(|&parent| is_function(parent))?;
	let index = function.parameters().iter().position(|&parameter| parameter == declaration)?;
	let role = Role::Parameter { receiver: scene.key(function), index, earlier_optionals: Vec::new() };
	(!is_shown_with(empty, function, scene.file)).then_some(role)
}

impl Scene<'_> {
	pub(super) fn empty_part(&self, part: N) -> Option<Candidate> {
		let empty = Some(emptiness_of(part)).filter(|empty| !empty.is_empty())?;
		let declaration = part.parent()?.parent()?;
		if !matches!(declaration.kind(), Kind::Parameter | Kind::PropertySignature) {
			return None;
		}
		let parts = parts_of_annotation(declaration);
		let at = parts.iter().position(|&one| one == part)?;
		let is_only_empty = parts.iter().all(|&one| !emptiness_of(one).is_empty());
		if is_only_empty || is_needed_here(declaration, empty) {
			return None;
		}
		let name = match name_of(declaration) {
			"" if is(declaration, Kind::Parameter) => "options",
			name => name,
		};
		let role = role_of(declaration, empty, self).filter(|_| !name.is_empty())?;
		let candidate = Candidate {
			key: self.key(part),
			proof: if empty == "null" { Proof::AGAINST_NULL } else { Proof::OF_TYPES },
			never_passed: empty,
			..self.candidate(declaration, name, role)?
		};
		let (start, end) = match at.checked_sub(1) {
			Some(before) => (end_of(parts[before]), end_of(part)),
			None => (start_of(part, self.file), start_of(parts[1], self.file)),
		};
		let found = self.removal(candidate, declaration, start, end, &format!("remove `| {empty}`"));
		let removed = self.file.get().text().get(start as usize..end as usize).unwrap_or_default();
		let has_comment = removed.contains("//") || removed.contains("/*");
		Some(if has_comment { Candidate { rewrites: Vec::new(), ..found } } else { found })
	}
}
