use super::table::Table;

const COURSE: u32 = 0;
const VISIT: u32 = 1;
const ALL: u32 = 2;
const CONTENT: u32 = 3;
const RESERVED: u32 = 4;

pub struct Layout {
	first: Vec<u32>,
}

impl Layout {
	pub fn of(tables: &[&Table]) -> (Layout, Vec<u32>) {
		let (mut first, mut owners) = (Vec::with_capacity(tables.len()), Vec::new());
		for (file, table) in (0..).zip(tables) {
			first.push(owners.len() as u32);
			let count = RESERVED as usize + 2 * table.statements.len() + table.exported.len();
			owners.extend(std::iter::repeat_n(file, count));
		}
		(Layout { first }, owners)
	}

	pub fn course(&self, file: u32) -> u32 {
		self.first[file as usize] + COURSE
	}

	pub fn visit(&self, file: u32) -> u32 {
		self.first[file as usize] + VISIT
	}

	pub fn all_of(&self, file: u32) -> u32 {
		self.first[file as usize] + ALL
	}

	pub fn content(&self, file: u32) -> u32 {
		self.first[file as usize] + CONTENT
	}

	pub fn shown(&self, file: u32, statement: u32) -> u32 {
		self.first[file as usize] + RESERVED + 2 * statement
	}

	pub fn whole(&self, file: u32, statement: u32) -> u32 {
		self.shown(file, statement) + 1
	}

	pub fn exported(&self, file: u32, table: &Table, at: u32) -> u32 {
		self.shown(file, table.statements.len() as u32) + at
	}
}
