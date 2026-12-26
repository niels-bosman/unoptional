use tsrs_checker::TypeFlags;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub enum About {
	Value,
	Default,
	Items,
	Holder,
	Name,
	Results,
	Told,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Proof {
	pub about: About,
	pub against_null: bool,
}

impl Proof {
	pub const OF_TYPES: Proof = Proof { about: About::Value, against_null: false };
	pub const OF_VALUES: Proof = Proof { about: About::Default, against_null: false };
	pub const AGAINST_NULL: Proof = Proof { about: About::Value, against_null: true };

	pub fn on(self, about: About) -> Proof {
		Proof { about, against_null: self.against_null && about != About::Name }
	}

	pub fn is_inside(self) -> bool {
		matches!(self.about, About::Items | About::Results | About::Told)
	}

	pub(super) fn is_about_items(self) -> bool {
		matches!(self.about, About::Items | About::Holder)
	}

	pub(super) fn empties(self) -> TypeFlags {
		if self.against_null { TypeFlags::Null } else { TypeFlags::Undefined | TypeFlags::Void }
	}
}
