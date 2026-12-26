use tsrs_core::json::{JsonMap, Value, marshal, unmarshal};

use crate::finding::{Answer, Finding, Old, Status, Suppressions};

pub struct Settings {
	pub root: String,
	pub configs: Vec<String>,
	pub fix: bool,
	pub memory: usize,
	pub old: Old,
	pub paths: Vec<String>,
	pub schemas: bool,
	pub since: Option<String>,
	pub suppressions: Suppressions,
	pub tests: bool,
	pub uses_cache: bool,
}

fn text_of(value: &Value) -> Option<String> {
	if let Value::String(text) = value { Some(text.to_string()) } else { None }
}

fn count_of(value: &Value) -> i64 {
	match value {
		Value::Integer(count) => *count,
		Value::Number(count) => *count as i64,
		_ => 0,
	}
}

fn suppressions_in(value: &Value) -> Suppressions {
	let Value::Object(files) = value else { return Suppressions::new() };
	let names = files.iter().filter_map(|(file, names)| match names {
		Value::Object(names) => Some(names.iter().map(move |(name, count)| (file, name, count_of(count)))),
		_ => None,
	});
	names.flatten().map(|(file, name, count)| ((file.to_string(), name.to_string()), count)).collect()
}

fn old_in(value: &Value) -> Old {
	let Value::Array(findings) = value else { return Old::new() };
	let mut old = Old::new();
	for finding in findings {
		let Value::Object(fields) = finding else { continue };
		let text = |name: &str| fields.get(name).and_then(text_of).unwrap_or_default();
		let is_warning = text("status") == Status::Warning.name();
		let identity = (["file", "owner", "name", "neverPassed"].map(text), is_warning);
		*old.entry(identity).or_default() += 1;
	}
	old
}

pub fn read(input: &str) -> Result<Settings, String> {
	let Value::Object(given) = unmarshal(input)? else { return Err("The settings are not an object.".into()) };
	let is_on = |name: &str| matches!(given.get(name), Some(Value::Bool(true)));
	let texts = |name: &str| match given.get(name) {
		Some(Value::Array(texts)) => texts.iter().filter_map(text_of).collect(),
		_ => Vec::new(),
	};
	Ok(Settings {
		root: given.get("root").and_then(text_of).ok_or("The settings have no root.")?,
		configs: texts("configs"),
		fix: is_on("fix"),
		memory: given.get("memory").map_or(usize::MAX, |memory| count_of(memory) as usize),
		old: given.get("old").map(old_in).unwrap_or_default(),
		paths: texts("paths"),
		schemas: is_on("schemas"),
		since: given.get("since").and_then(text_of),
		suppressions: given.get("suppressions").map(suppressions_in).unwrap_or_default(),
		tests: is_on("tests"),
		uses_cache: is_on("cache"),
	})
}

fn object<const N: usize>(fields: [(&'static str, Value); N]) -> Value {
	let mut object = JsonMap::new();
	for (name, value) in fields {
		object.insert(name, value);
	}
	Value::Object(object)
}

fn text(value: &str) -> Value {
	Value::String(value.into())
}

fn number(value: usize) -> Value {
	Value::Integer(value as i64)
}

fn describe(finding: &Finding) -> Value {
	object([
		("kind", text(finding.kind)),
		("name", text(finding.name)),
		("owner", text(finding.owner)),
		("file", text(&finding.file)),
		("line", number(finding.line)),
		("column", number(finding.column)),
		("callers", number(finding.callers)),
		("passedAt", Value::Array(finding.passed_at.iter().map(|place| text(place)).collect())),
		("neverPassed", text(finding.never_passed)),
		("neededAt", Value::Array(finding.needed_at.iter().map(|place| text(place)).collect())),
		("advice", text(&finding.advice)),
		("status", text(finding.status.name())),
	])
}

pub fn write(answer: Result<Answer, String>) -> String {
	let answer = match answer {
		Ok(Answer { findings, files, start }) => object([
			("files", number(files)),
			("findings", Value::Array(findings.iter().map(describe).collect())),
			("since", text(start.as_ref().map_or("", |start| &start.name))),
			("hasChanges", Value::Bool(start.is_none_or(|start| start.has_changes))),
		]),
		Err(message) => object([("error", text(&message))]),
	};
	marshal(&answer).expect("an answer without numbers that JSON lacks")
}
