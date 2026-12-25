use crate::facts::Key;
use crate::lane::Proof;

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

pub enum Role {
	Parameter { receiver: Key, index: usize, earlier_optionals: Vec<Key> },
	Property { owners: Vec<Key> },
	Schema,
}

pub struct Candidate {
	pub key: Key,
	pub name: &'static str,
	pub owner: &'static str,
	pub start: u32,
	pub role: Role,
	pub proof: Proof,
	pub blanks: Vec<Edit>,
	pub advice: String,
	pub rewrites: Vec<Rewrite>,
}

impl Candidate {
	pub fn is_parameter(&self) -> bool {
		matches!(self.role, Role::Parameter { .. })
	}
	pub fn is_property(&self) -> bool {
		matches!(self.role, Role::Property { .. })
	}
	pub fn is_testable(&self) -> bool {
		!self.blanks.is_empty()
	}
}
