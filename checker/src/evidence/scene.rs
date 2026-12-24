use tsrs_ast::{Kind, SourceFile};
use tsrs_core::P;

use super::candidates::{Candidate, Edit, Rewrite, Role};
use crate::facts::{FileId, Key};
use crate::syntax::*;
use crate::workspace::{Files, is_declaration_file, is_java_script, is_script};

pub struct Scene<'a> {
	pub files: &'a Files,
	pub file: P<SourceFile>,
	pub id: FileId,
}

impl Scene<'_> {
	pub fn key(&self, node: N) -> Key {
		key_in(self.id, node)
	}

	fn edit(&self, start: u32, end: u32) -> Option<Edit> {
		let from = original_position(self.file, start)?;
		Some(Edit { start: from, end: from + end - start })
	}

	fn rewrite(&self, declaration: N, start: u32, end: u32, text: String) -> Vec<Rewrite> {
		let source = self.file.get().text();
		let declaration = source.get(start_of(declaration, self.file) as usize..end as usize).unwrap_or_default();
		self.edit(start, end).map(|edit| Rewrite { edit, text, declaration }).into_iter().collect()
	}

	fn candidate(&self, node: N, name: &'static str, role: Role) -> Option<Candidate> {
		Some(Candidate {
			key: self.key(node),
			name,
			start: original_start(node, self.file)?,
			role,
			blanks: Vec::new(),
			advice: String::new(),
			rewrites: Vec::new(),
		})
	}

	fn removal(&self, candidate: Candidate, node: N, start: u32, end: u32, advice: &str) -> Candidate {
		Candidate {
			advice: advice.into(),
			blanks: self.edit(start, end).into_iter().collect(),
			rewrites: self.rewrite(node, start, end, String::new()),
			..candidate
		}
	}

	fn removal_of_default(&self, candidate: Candidate, node: N, value: N) -> Candidate {
		if let Some(annotation) = node.type_node() {
			return self.removal(candidate, node, end_of(annotation), end_of(value), "remove the default");
		}
		let name = self.files.name(self.id);
		if !is_script(name) || is_java_script(name) {
			return Candidate { advice: "remove the default".into(), ..candidate };
		}
		let function = node.parent().expect("a parameter has a function");
		let known = if takes_types_from_context(function) { "" } else { type_of_literal(value) };
		if known.is_empty() {
			return Candidate { advice: "replace the default by a type".into(), ..candidate };
		}
		let start = end_of(node.name().expect("a parameter has a name"));
		Candidate {
			advice: format!("replace the default by `: {known}`"),
			rewrites: self.rewrite(node, start, end_of(value), format!(": {known}")),
			..candidate
		}
	}

	fn parameter(&self, node: N) -> Option<Candidate> {
		let function = node.parent().filter(|&parent| is_function(parent))?;
		let mark = node.question_token();
		let default = node.initializer();
		mark.or(default)?;
		let index = function.parameters().iter().position(|&parameter| parameter == node)?;
		let earlier = function.parameters()[..index].iter().filter(|earlier| earlier.question_token().is_some());
		let role = Role::Parameter {
			receiver: self.key(function),
			index,
			earlier_optionals: earlier.map(|&earlier| self.key(earlier)).collect(),
		};
		let name = match name_of(node) {
			"" => "options",
			name => name,
		};
		let candidate = self.candidate(node, name, role)?;
		Some(match (mark, default) {
			(Some(mark), _) => self.removal(candidate, node, end_of(mark) - 1, end_of(mark), "remove the `?`"),
			(None, Some(value)) => self.removal_of_default(candidate, node, value),
			(None, None) => candidate,
		})
	}

	fn property(&self, node: N) -> Option<Candidate> {
		let mark = node.postfix_token().filter(|&mark| is(mark, Kind::QuestionToken))?;
		let name = Some(name_of(node)).filter(|name| !name.is_empty())?;
		let owners = type_owners(node).map(|owner| self.key(owner)).collect();
		let candidate = self.candidate(node, name, Role::Property { owners })?;
		Some(self.removal(candidate, node, end_of(mark) - 1, end_of(mark), "remove the `?`"))
	}

	fn schema(&self, node: N) -> Option<Candidate> {
		let (start, end) = optional_schema_span(node.initializer()?, self.file)?;
		let name = Some(name_of(node)).filter(|name| !name.is_empty())?;
		let candidate = self.candidate(node, name, Role::Schema)?;
		Some(Candidate {
			blanks: self.edit(start, end).into_iter().collect(),
			advice: "remove `optional`".into(),
			..candidate
		})
	}

	pub fn candidate_at(&self, node: N) -> Option<Candidate> {
		let found = match node.kind() {
			Kind::Parameter => self.parameter(node),
			Kind::PropertySignature | Kind::MethodSignature => self.property(node),
			Kind::PropertyAssignment => self.schema(node),
			_ => None,
		};
		found.filter(|_| !is_declaration_file(self.files.name(self.id)) && !is_ambient(node))
	}
}

fn takes_types_from_context(function: N) -> bool {
	let Some(parent) = function.parent() else { return false };
	let is_untyped_variable = is(parent, Kind::VariableDeclaration) && parent.type_node().is_none();
	is(parent, Kind::ObjectLiteralExpression)
		|| (matches!(function.kind(), Kind::ArrowFunction | Kind::FunctionExpression) && !is_untyped_variable)
}

fn type_of_literal(value: N) -> &'static str {
	match value.kind() {
		Kind::PrefixUnaryExpression => {
			let unary = value.as_prefix_unary_expression();
			if unary.operator == Kind::MinusToken { type_of_literal(unary.operand) } else { "" }
		}
		Kind::StringLiteral | Kind::NoSubstitutionTemplateLiteral | Kind::TemplateExpression => "string",
		Kind::TrueKeyword | Kind::FalseKeyword => "boolean",
		Kind::NumericLiteral => "number",
		_ => "",
	}
}

fn optional_schema_span(value: N, file: P<SourceFile>) -> Option<(u32, u32)> {
	if !is_call(value) || !is_property_access(callee_of(value)) {
		return None;
	}
	let callee = callee_of(value);
	let name = callee_name(callee);
	let given = value.arguments();
	if given.len() == 1 && (name == "Optional" || name == "optional") {
		return Some((start_of(callee, file), end_of(callee)));
	}
	(given.is_empty() && name == "optional").then(|| (end_of(callee_of(callee)), end_of(value)))
}
