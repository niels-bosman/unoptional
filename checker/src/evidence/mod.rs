mod arguments;
mod calls;
mod candidates;
mod claimed;
mod containers;
mod distrust;
mod doubts;
mod dynamic_imports;
mod empties;
mod escapes;
mod flows;
mod glob;
mod handed;
mod index;
mod inherited;
mod judge;
mod ledger;
mod links;
mod modules;
mod names;
mod namespaces;
mod offers;
mod outline;
mod outside;
mod outsiders;
mod overview;
mod places;
mod poured;
mod reach;
mod recalled;
mod receivers;
mod removals;
mod samples;
mod scene;
mod stages;
mod supplies;
mod supply;
mod survey;
mod targets;
mod templates;
mod trust;
mod unchecked;
mod unread_lines;
mod uses;
mod visits;

use rustc_hash::FxHashMap;

use crate::crew::Crew;
use crate::facts::{FileId, Key, Set};
use crate::protocol::Settings;

pub use candidates::{ByDeclaration, Candidate, Edit, Rewrite, Role, STAND_INS};
pub use judge::Judgement;
use judge::Known;
use overview::{Overview, overview};
use reach::Reach;
pub use reach::{Parts, Reached};
use stages::Case;
use survey::Survey;

pub struct Verdict {
	pub judgements: Vec<Judgement>,
	surveys: FxHashMap<FileId, Survey>,
	reach: Reach,
}

impl Verdict {
	pub fn affected_by(&self, keys: impl Iterator<Item = Key>) -> Reached {
		self.reach.files_affected_by(keys)
	}

	pub fn statements_at(&self, file: FileId, positions: impl Iterator<Item = u32>) -> Set<usize> {
		let survey = &self.surveys[&file];
		let count = survey.file.get().statements().nodes().len();
		positions.map(|position| survey.statement_at(position)).filter(|&at| at < count).collect()
	}

	pub fn affected_by_all(&self, reached: &[Reached], file: FileId) -> Parts {
		let survey = &self.surveys[&file];
		reached.iter().fold(Parts::Whole, |parts, reached| parts.shared_with(reached.parts_of(survey)))
	}
}

pub fn investigate(crew: &Crew, settings: &Settings) -> Verdict {
	let (surveys, Overview { mut index, ledger, outlines }) = overview(crew);
	index.follow_links();
	let files = crew.world.files;
	let mut asked: Vec<&'static Candidate> = index.candidates.iter().collect();
	let owners: Set<FileId> = asked.iter().map(|candidate| candidate.key.file).collect();
	let mut owners: Vec<FileId> = owners.into_iter().collect();
	owners.sort_by_key(|&file| files.name(file));
	let place: FxHashMap<FileId, usize> = owners.into_iter().zip(0..).collect();
	asked.sort_by_key(|candidate| (place[&candidate.key.file], candidate.start, candidate.key.pos));
	let reach = Reach::new(outlines, files);
	let mut case = Case { crew, surveys, index, ledger, reach, listed: Set::default(), asked, settings };
	case.link();
	case.screen();
	case.trust();
	case.doubt();
	case.weigh();
	let judgements = case.judge(Known::Everything);
	let surveys = case.surveys.into_iter().flatten().map(|survey| (survey.id, survey)).collect();
	Verdict { judgements, surveys, reach: case.reach }
}
