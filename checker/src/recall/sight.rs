use rustc_hash::FxHashMap;
use tsrs_ast::SourceFile;
use tsrs_compiler::Program;
use tsrs_core::P;

use super::bytes::{Reader, Writer};
use super::facts::Facts;
use super::layout::Layout;
use super::marks::{Kept, Marks};
use super::net::{Net, Targets};
use super::page::{Loaded, Pages, load};
use super::shape::Shape;
use super::table::{Table, first_name};
use crate::facts::{FileId, Set};
use crate::threads::{parallel, threads};
use crate::workspace::{Files, is_outside};

const FACTOR: u128 = 0x9e37_79b9_7f4a_7c15_f39c_c060_5ced_c835;

pub type Place = (FileId, u32);

pub struct Sight {
	outside: u128,
	at: FxHashMap<FileId, u32>,
	files: Vec<FileId>,
	contents: Vec<u128>,
	layout: Layout,
	shape: Shape,
	global: Vec<u32>,
}

pub struct Prints<'a> {
	sight: &'a Sight,
	global: u128,
	places: Vec<u128>,
}

fn mixed(print: u128) -> u128 {
	let print = (print ^ (print >> 67)).wrapping_mul(FACTOR);
	print ^ (print >> 61)
}

fn starts_seen_everywhere(layout: &Layout, tables: &[&Table], shown: &Set<u32>) -> Vec<u32> {
	let mut starts = Vec::new();
	for (file, table) in (0..).zip(tables) {
		starts.extend(table.global.iter().map(|&at| layout.shown(file, at)));
		if table.is_named_everywhere || shown.contains(&file) {
			starts.push(layout.all_of(file));
		}
	}
	starts
}

impl Sight {
	pub fn of(program: &Program, known: &Files, pages: &Pages) -> Sight {
		let chunks: Vec<&[P<SourceFile>]> = program.source_files().chunks(64).collect();
		let load_all = |chunk: &&[P<SourceFile>]| -> Vec<Loaded> {
			chunk.iter().map(|&file| load(program, file, pages)).collect()
		};
		let loaded: Vec<Loaded> = parallel(&chunks, threads(), load_all).into_iter().flatten().collect();
		let (own, outside): (Vec<Loaded>, Vec<Loaded>) =
			loaded.into_iter().partition(|loaded| !is_outside(loaded.file.get().file_name()));
		let mut print = Writer::default();
		print.text(&format!("{:?}", program.options().get()));
		for loaded in &outside {
			print.fixed(loaded.content.to_le_bytes());
		}
		let at: FxHashMap<P<SourceFile>, u32> = own.iter().zip(0..).map(|(loaded, at)| (loaded.file, at)).collect();
		let tables: Vec<&Table> = own.iter().filter_map(|loaded| pages[&loaded.file].table.as_ref()).collect();
		let targets_of = |loaded: &Loaded| {
			let mut targets = Targets::default();
			for (name, file) in &loaded.imported {
				targets.entry(name).or_default().extend(at.get(file));
			}
			targets
		};
		let targets: Vec<Targets> = own.iter().map(targets_of).collect();
		let options = program.options().get();
		let factories = [&options.jsx_factory, &options.jsx_fragment_factory, &options.react_namespace];
		let factories: Vec<&'static str> =
			factories.map(|name| first_name(name)).into_iter().chain(["React"]).collect();
		let net = Net::new(&tables, &targets, &factories);
		let shown = outside.iter().flat_map(|loaded| &loaded.imported).filter_map(|(_, file)| at.get(file).copied());
		let is_global = (0..).zip(&tables).filter(|(_, table)| table.is_seen_everywhere).map(|(file, _)| file);
		let starts = starts_seen_everywhere(&net.layout, &tables, &shown.collect());
		let shape = Shape::new(&net, own.len() as u32);
		let files: Vec<FileId> = own.iter().map(|loaded| known.id(loaded.file)).collect();
		Sight {
			outside: print.print(),
			global: starts.into_iter().map(|node| shape.of[node as usize]).chain(is_global).collect(),
			at: files.iter().copied().zip(0..).collect(),
			files,
			contents: own.iter().map(|loaded| loaded.content).collect(),
			shape,
			layout: net.layout,
		}
	}

	fn place(&self, node: u32) -> u32 {
		self.shape.of[node as usize]
	}

	pub fn prints(&self, facts: &Facts, wanted: Option<&[FileId]>) -> Prints<'_> {
		let own = self.files.iter().zip(&self.contents);
		let own = own.map(|(&file, content)| mixed(content ^ mixed(facts.at(file)))).collect();
		let starts = wanted.map(|wanted| {
			let visits = wanted.iter().filter_map(|file| Some(self.place(self.layout.visit(*self.at.get(file)?))));
			visits.chain(self.global.iter().copied()).collect::<Vec<_>>()
		});
		let places = self.shape.prints(own, starts.as_deref(), mixed);
		let global = self.global.iter().fold(self.outside, |sum, &place| sum.wrapping_add(places[place as usize]));
		Prints { sight: self, global: mixed(global), places }
	}
}

impl Prints<'_> {
	fn at(&self, node: u32) -> u128 {
		self.places[self.sight.place(node) as usize]
	}

	pub fn of(&self, file: FileId) -> Option<Writer> {
		let &at = self.sight.at.get(&file)?;
		let mut print = Writer::default();
		for part in [self.global, self.at(self.sight.layout.visit(at))] {
			print.fixed(part.to_le_bytes());
		}
		Some(print)
	}

	fn all_at(&self, places: &[(FileId, u32)]) -> Option<u128> {
		let mut sum = 0_u128;
		for &(file, statement) in places {
			let &at = self.sight.at.get(&file)?;
			sum = sum.wrapping_add(self.at(self.sight.layout.whole(at, statement)));
		}
		Some(sum)
	}

	pub fn keep_asked(&self, asked: &Set<Place>, to: &mut Writer, marks: &Marks) -> Option<()> {
		let asked: Vec<Place> = asked.iter().copied().collect();
		let print = self.all_at(&asked)?;
		to.all(asked.iter(), |to, (file, statement)| {
			file.keep(to, marks);
			to.number(u64::from(*statement));
		});
		to.fixed(print.to_le_bytes());
		Some(())
	}

	pub fn still_hold(&self, from: &mut Reader, marks: &Marks) -> Option<()> {
		let asked = from.all(|from| Some((FileId::recall(from, marks)?, from.number()? as u32)))?;
		(u128::from_le_bytes(from.fixed()?) == self.all_at(&asked)?).then_some(())
	}
}
