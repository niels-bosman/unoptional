use crate::facts::Key;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum Name {
	Text(&'static str),
	Signature(&'static str),
	Candidate(Key),
	Statement(u32),
	Export(&'static str, &'static str),
	Import(&'static str),
}

impl Name {
	pub fn text(self) -> Option<&'static str> {
		match self {
			Name::Text(text) | Name::Signature(text) => Some(text),
			_ => None,
		}
	}
}

pub const DEFAULT: Name = Name::Text("default");
pub const EVERYTHING: Name = Name::Text("*");
pub const WHOLE_FILE: Name = Name::Text("");
