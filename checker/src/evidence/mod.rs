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
mod filled;
mod flows;
mod glob;
mod handed;
mod handlers;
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
mod withheld;

use rustc_hash::FxHashMap;

use crate::crew::Crew;
use crate::facts::{FileId, Key, Set};
use crate::lane::{About, Proof};
use crate::protocol::Settings;

pub use candidates::{ByDeclaration, Candidate, Edit, Rewrite, Role, STAND_INS};
pub use judge::Judgement;
use judge::Known;
use names::Name;
use outline::names_set_by;
use overview::{Overview, overview};
use reach::Reach;
pub use reach::{Parts, Reached};
use stages::Case;
use survey::Survey;
pub use withheld::Withheld;

pub struct Verdict {
	pub judgements: Vec<Judgement>,
	pub withheld: Withheld,
	surveys: FxHashMap<FileId, Survey>,
	reach: Reach,
}

impl Verdict {
	fn changed_by(&self, candidate: &Candidate) -> Vec<(FileId, Name)> {
		let key = candidate.key;
		let mut names = vec![Name::Candidate(key)];
		if matches!(candidate.role, Role::Check) {
			let survey = &self.surveys[&key.file];
			let around = survey.file.get().statements().nodes().get(survey.statement_at(key.pos));
			names.extend(around.into_iter().flat_map(|&statement| names_set_by(statement)));
		}
		names.into_iter().map(|name| (key.file, name)).collect()
	}

	pub fn affected_by<'a>(&self, candidates: impl Iterator<Item = &'a Candidate>) -> Reached {
		self.reach.files_naming(candidates.flat_map(|candidate| self.changed_by(candidate)))
	}

	pub fn names_any(&self, file: FileId, names: &Set<&str>) -> bool {
		self.surveys[&file].names.keys().any(|name| names.contains(name))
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
	judge_all(crew, settings, overview(crew))
}

pub fn proven_strictly(crew: &Crew, settings: &Settings, asked: &[&Candidate], against_null: bool) -> Set<Key> {
	let proof = Proof { about: About::Default, against_null };
	let (surveys, mut found) = overview(crew);
	found.index.candidates = asked.iter().map(|candidate| &*Box::leak(Box::new(candidate.asked_for(proof)))).collect();
	let proven = judge_all(crew, settings, (surveys, found)).judgements.into_iter();
	let is_certain = |judgement: &Judgement| judgement.needed_at.is_empty() && judgement.types_from.is_empty();
	proven.filter(is_certain).map(|judgement| judgement.candidate.key).collect()
}

fn judge_all(crew: &Crew, settings: &Settings, (surveys, found): (Vec<Vec<Survey>>, Overview)) -> Verdict {
	let Overview { mut index, ledger, outlines } = found;
	index.follow_links();
	let files = crew.world.files;
	let mut asked: Vec<&'static Candidate> = index.candidates.iter().collect();
	let owners: Set<FileId> = asked.iter().map(|candidate| candidate.key.file).collect();
	let mut owners: Vec<FileId> = owners.into_iter().collect();
	owners.sort_by_key(|&file| files.name(file));
	let place: FxHashMap<FileId, usize> = owners.into_iter().zip(0..).collect();
	asked.sort_by_key(|candidate| (place[&candidate.key.file], candidate.start, candidate.key.pos));
	let reach = Reach::new(outlines, files);
	let (listed, withheld) = (Set::default(), Withheld::default());
	let mut case = Case { crew, surveys, index, ledger, reach, listed, asked, withheld, settings };
	case.link();
	case.screen();
	case.trust();
	case.doubt();
	case.weigh();
	let judgements = case.judge(Known::Everything);
	let surveys = case.surveys.into_iter().flatten().map(|survey| (survey.id, survey)).collect();
	Verdict { judgements, withheld: case.withheld, surveys, reach: case.reach }
}
