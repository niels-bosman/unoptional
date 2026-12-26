use rustc_hash::FxHashMap;

use crate::facts::Key;
use crate::lane::{Definition, Proof};

pub const STAND_INS: [(&str, &str); 3] = [("string", ":ª"), ("number", ":µ"), ("boolean", ":º")];

pub fn stand_in_for(name: &str) -> &'static str {
	STAND_INS.iter().find(|(known, _)| *known == name).map_or(":any", |(_, draft)| draft)
}

#[derive(Clone, Copy, Debug)]
pub struct Edit {
	pub start: u32,
	pub end: u32,
	pub draft: &'static str,
}

pub struct Rewrite {
	pub edit: Edit,
	pub text: String,
	pub declaration: &'static str,
}

#[derive(Clone)]
pub enum Role {
	Parameter { receiver: Key, index: usize, earlier_optionals: Vec<Key> },
	Property { owners: Vec<Key> },
	Schema,
	Check,
}

pub struct Candidate {
	pub key: Key,
	pub declaration: Key,
	pub name: &'static str,
	pub owner: &'static str,
	pub start: u32,
	pub role: Role,
	pub proof: Proof,
	pub blanks: Vec<Edit>,
	pub advice: String,
	pub never_passed: &'static str,
	pub rewrites: Vec<Rewrite>,
}

impl Candidate {
	pub fn asked_for(&self, proof: Proof) -> Candidate {
		Candidate {
			role: self.role.clone(),
			proof,
			blanks: Vec::new(),
			advice: String::new(),
			rewrites: Vec::new(),
			..*self
		}
	}
	pub fn is_parameter(&self) -> bool {
		matches!(self.role, Role::Parameter { .. })
	}
	pub fn place(&self) -> Option<usize> {
		match self.role {
			Role::Parameter { index, .. } => Some(index),
			_ => None,
		}
	}
	pub fn is_property(&self) -> bool {
		matches!(self.role, Role::Property { .. })
	}
	pub fn is_testable(&self) -> bool {
		!self.blanks.is_empty()
	}
}

#[derive(Default)]
pub struct ByDeclaration(FxHashMap<Key, Vec<&'static Candidate>>);

impl ByDeclaration {
	pub fn has(&self, declaration: Key) -> bool {
		self.0.contains_key(&declaration)
	}

	pub fn iter(&self) -> impl Iterator<Item = &'static Candidate> {
		self.0.values().flatten().copied()
	}

	pub fn among(&self, definitions: &[Definition]) -> impl Iterator<Item = &'static Candidate> {
		definitions.iter().filter_map(|definition| self.0.get(&definition.key)).flatten().copied()
	}
}

impl Extend<&'static Candidate> for ByDeclaration {
	fn extend<I: IntoIterator<Item = &'static Candidate>>(&mut self, candidates: I) {
		for candidate in candidates {
			self.0.entry(candidate.declaration).or_default().push(candidate);
		}
	}
}

impl FromIterator<&'static Candidate> for ByDeclaration {
	fn from_iter<I: IntoIterator<Item = &'static Candidate>>(candidates: I) -> ByDeclaration {
		let mut all = ByDeclaration::default();
		all.extend(candidates);
		all
	}
}
