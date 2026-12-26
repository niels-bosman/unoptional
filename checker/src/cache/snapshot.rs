use crate::disk::{Kind, Stamp, earlier};
use crate::recall::{Reader, Writer};

#[derive(Clone)]
pub struct File {
	pub name: &'static str,
	pub stamp: Option<Stamp>,
	pub print: u128,
	pub is_loaded: bool,
}

#[derive(Clone, Default)]
pub struct Folder {
	pub path: &'static str,
	pub stamp: Option<Stamp>,
	pub is_walked: bool,
	pub has_links: bool,
	pub entries: Option<u128>,
	pub kinds: Vec<(&'static str, Kind)>,
	pub files: Vec<File>,
}

#[derive(Clone, Default)]
pub struct Snapshot {
	pub folders: Vec<Folder>,
	pub linked: Vec<(&'static str, Kind)>,
	pub links: Vec<(&'static str, &'static str)>,
	pub rules: Vec<File>,
	pub listing: u128,
}

fn write_stamp(to: &mut Writer, stamp: Option<Stamp>) {
	to.number(u64::from(stamp.is_some()));
	for part in stamp.into_iter().flat_map(|Stamp(parts)| parts) {
		to.fixed(part.to_le_bytes());
	}
}

fn read_stamp(from: &mut Reader) -> Option<Option<Stamp>> {
	if from.number()? == 0 {
		return Some(None);
	}
	let mut parts = [0; 4];
	for part in &mut parts {
		*part = u64::from_le_bytes(from.fixed()?);
	}
	Some(Some(Stamp(parts)))
}

fn write_kind(to: &mut Writer, (name, kind): (&str, Kind)) {
	to.text(name);
	to.number(kind as u64);
}

fn read_kind(from: &mut Reader) -> Option<(&'static str, Kind)> {
	let name = from.text()?;
	let kind = [Kind::Missing, Kind::File, Kind::Folder].into_iter().nth(from.number()? as usize)?;
	Some((name, kind))
}

impl File {
	fn write(&self, to: &mut Writer) {
		to.text(self.name);
		write_stamp(to, self.stamp);
		to.fixed(self.print.to_le_bytes());
		to.number(u64::from(self.is_loaded));
	}

	fn read(from: &mut Reader) -> Option<File> {
		Some(File {
			name: from.text()?,
			stamp: read_stamp(from)?,
			print: u128::from_le_bytes(from.fixed()?),
			is_loaded: from.number()? == 1,
		})
	}
}

impl Folder {
	fn write(&self, to: &mut Writer) {
		to.text(self.path);
		write_stamp(to, self.stamp);
		to.number(u64::from(self.is_walked) | u64::from(self.has_links) << 1 | u64::from(self.entries.is_some()) << 2);
		if let Some(entries) = self.entries {
			to.fixed(entries.to_le_bytes());
		}
		to.all(self.kinds.iter(), |to, &kind| write_kind(to, kind));
		to.all(self.files.iter(), |to, file| file.write(to));
	}

	fn read(from: &mut Reader) -> Option<Folder> {
		let (path, stamp, marks) = (from.text()?, read_stamp(from)?, from.number()?);
		Some(Folder {
			path,
			stamp,
			is_walked: marks & 1 != 0,
			has_links: marks & 2 != 0,
			entries: if marks & 4 == 0 { None } else { Some(u128::from_le_bytes(from.fixed()?)) },
			kinds: from.all(read_kind)?,
			files: from.all(File::read)?,
		})
	}
}

impl Snapshot {
	pub fn write(&self, to: &mut Writer) {
		to.fixed(self.listing.to_le_bytes());
		to.all(self.folders.iter(), |to, folder| folder.write(to));
		to.all(self.linked.iter(), |to, &kind| write_kind(to, kind));
		to.all(self.links.iter(), |to, (path, real)| {
			to.text(path);
			to.text(real);
		});
		to.all(self.rules.iter(), |to, rule| rule.write(to));
	}

	pub fn read(from: &mut Reader) -> Option<Snapshot> {
		Some(Snapshot {
			listing: u128::from_le_bytes(from.fixed()?),
			folders: from.all(Folder::read)?,
			linked: from.all(read_kind)?,
			links: from.all(|from| Some((from.text()?, from.text()?)))?,
			rules: from.all(File::read)?,
		})
	}
}

pub fn stamp_of(folder: &str) -> Option<Stamp> {
	let has_other_entries = earlier().is_some_and(|earlier| earlier.has_other_entries(folder));
	if has_other_entries { None } else { Stamp::of(&on_disk(folder)) }
}

pub fn on_disk(folder: &str) -> String {
	if folder.contains('/') { folder.to_owned() } else { format!("{folder}/") }
}
