use xxhash_rust::xxh3::{xxh3_64, xxh3_128};

#[derive(Default)]
pub struct Writer(Vec<u8>);

impl Writer {
	pub fn number(&mut self, mut value: u64) {
		while value >= 0x80 {
			self.0.push(value as u8 | 0x80);
			value >>= 7;
		}
		self.0.push(value as u8);
	}

	pub fn fixed<const N: usize>(&mut self, bytes: [u8; N]) {
		self.0.extend(bytes);
	}

	pub fn text(&mut self, text: &str) {
		self.bytes(text.as_bytes());
	}

	pub fn bytes(&mut self, bytes: &[u8]) {
		self.number(bytes.len() as u64);
		self.0.extend(bytes);
	}

	pub fn all<T>(&mut self, items: impl ExactSizeIterator<Item = T>, mut write: impl FnMut(&mut Writer, T)) {
		self.number(items.len() as u64);
		for item in items {
			write(self, item);
		}
	}

	pub fn print(&self) -> u128 {
		xxh3_128(&self.0)
	}

	pub fn content(self) -> Vec<u8> {
		self.0
	}

	pub fn sealed(mut self) -> Vec<u8> {
		let seal = xxh3_64(&self.0);
		self.fixed(seal.to_le_bytes());
		self.0
	}
}

#[derive(Clone, Copy)]
pub struct Reader(&'static [u8]);

impl Reader {
	pub fn of(bytes: &'static [u8]) -> Reader {
		Reader(bytes)
	}

	pub fn unsealed(bytes: &'static [u8]) -> Option<Reader> {
		let (content, seal) = bytes.split_last_chunk::<8>()?;
		(xxh3_64(content).to_le_bytes() == *seal).then_some(Reader(content))
	}

	pub fn number(&mut self) -> Option<u64> {
		let mut value = 0;
		for shift in (0..64).step_by(7) {
			let (&byte, rest) = self.0.split_first()?;
			self.0 = rest;
			value |= u64::from(byte & 0x7f) << shift;
			if byte < 0x80 {
				return Some(value);
			}
		}
		None
	}

	pub fn fixed<const N: usize>(&mut self) -> Option<[u8; N]> {
		let (bytes, rest) = self.0.split_first_chunk()?;
		self.0 = rest;
		Some(*bytes)
	}

	pub fn bytes(&mut self) -> Option<&'static [u8]> {
		let length = usize::try_from(self.number()?).ok()?;
		let (bytes, rest) = self.0.split_at_checked(length)?;
		self.0 = rest;
		Some(bytes)
	}

	pub fn text(&mut self) -> Option<&'static str> {
		std::str::from_utf8(self.bytes()?).ok()
	}

	pub fn all<T>(&mut self, mut read: impl FnMut(&mut Reader) -> Option<T>) -> Option<Vec<T>> {
		let count = usize::try_from(self.number()?).ok()?;
		let mut items = Vec::with_capacity(count.min(self.0.len()));
		for _ in 0..count {
			items.push(read(self)?);
		}
		Some(items)
	}
}
