use std::sync::{Arc, Mutex};

use super::baseline::Piece;
use super::edited::Edited;
use super::errors::Errors;
use super::hunt::Hunt;
use super::jobs::{FileCheck, Job, Purpose, Rounds};
use super::problems::Problem;
use super::{Candidates, Confirm, after_an_optional, keys_of, without};
use crate::evidence::Candidate;
use crate::facts::{FileId, Set, words_in};
use crate::threads::{parallel, threads};

struct Broken {
	file: FileId,
	blamed: Candidates,
	is_explained: bool,
}

struct Progress {
	left: Candidates,
	edited: &'static Edited,
	asked: Set<FileId>,
	broken: Vec<Broken>,
	open: usize,
	is_first: bool,
}

pub struct Search {
	member: usize,
	progress: Mutex<Progress>,
}

struct Tries {
	hunt: Hunt,
	ends: Vec<usize>,
}

pub struct Question {
	search: Arc<Search>,
	file: FileId,
	tries: Option<Tries>,
	learns: bool,
	answers: Mutex<Vec<Option<Vec<Problem>>>>,
}

impl Search {
	pub fn new(member: usize, left: Candidates, edited: &'static Edited) -> Search {
		let (asked, broken) = (Set::default(), Vec::new());
		Search { member, progress: Mutex::new(Progress { left, edited, asked, broken, open: 1, is_first: true }) }
	}
}

impl Confirm {
	pub(super) fn search_file(&self, search: &Arc<Search>, file: FileId, rounds: &Rounds) {
		let mut progress = search.progress.lock().unwrap();
		if progress.asked.insert(file) {
			progress.open += 1;
			let edited = progress.edited;
			drop(progress);
			self.ask(search, file, None, vec![edited], rounds);
		}
	}

	pub(super) fn search_rest(&self, search: &Arc<Search>, files: &[FileId], rounds: &Rounds) {
		for &file in files {
			self.search_file(search, file, rounds);
		}
		self.settle(search, None, rounds);
	}

	fn ask(
		&self,
		search: &Arc<Search>,
		file: FileId,
		tries: Option<Tries>,
		mut programs: Vec<&'static Edited>,
		rounds: &Rounds,
	) {
		let member = search.member;
		let learns = !self.baselines_alone[member].knows(file, Piece::Whole);
		programs.extend(learns.then(|| self.edited(member, &[])));
		let answers = Mutex::new(programs.iter().map(|_| None).collect());
		let question = Arc::new(Question { search: Arc::clone(search), file, tries, learns, answers });
		let programs: Vec<_> = programs.into_iter().enumerate().collect();
		let jobs = parallel(&programs, threads(), |&(at, edited)| {
			let items = vec![FileCheck::new(file, None, self.micros_for(member, file, 0))];
			let purpose = Purpose::Answer(Arc::clone(&question), at);
			let candidates = Candidates::new();
			self.recalled(Job { member, items, candidates, edited, errors: Mutex::default(), purpose })
		});
		rounds.add(jobs);
	}

	pub(super) fn answer(&self, question: &Question, at: usize, errors: Errors, rounds: &Rounds) {
		let mut answers = question.answers.lock().unwrap();
		answers[at] = Some(errors.into_iter().flat_map(|(_, own)| own).collect());
		if answers.iter().any(Option::is_none) {
			return;
		}
		let mut answers: Vec<_> = std::mem::take(&mut *answers).into_iter().flatten().collect();
		let before = &self.baselines_alone[question.search.member];
		if let Some(errors) = question.learns.then(|| answers.pop()).flatten() {
			before.learn(question.file, Piece::Whole, || errors);
		}
		let new: Vec<_> = answers.into_iter().map(|errors| before.only_new(question.file, errors)).collect();
		self.conclude(question, &new, rounds);
	}

	fn conclude(&self, question: &Question, tried: &[Vec<Problem>], rounds: &Rounds) {
		let (search, file) = (&question.search, question.file);
		let (hunt, blamed) = match &question.tries {
			Some(Tries { hunt, ends }) => {
				let mut hunt = hunt.clone();
				let first_broken = hunt.narrow_to(ends, tried);
				let blamed = first_broken.map(|at| self.blamed_for(&tried[at], hunt.suspects()));
				(hunt, blamed.unwrap_or_default())
			}
			None if tried[0].is_empty() => return self.settle(search, None, rounds),
			None => {
				let left = search.progress.lock().unwrap().left.clone();
				(self.hunt(file, &tried[0], &left), self.blamed_for(&tried[0], &left))
			}
		};
		let is_explained = question.tries.is_none() && self.explains(&blamed, &tried[0]);
		if !blamed.is_empty() {
			self.settle(search, Some(Broken { file, blamed, is_explained }), rounds);
		} else if hunt.has_caught() {
			let blamed = hunt.suspects().to_vec();
			self.settle(search, Some(Broken { file, blamed, is_explained }), rounds);
		} else {
			let ends = hunt.ends();
			let programs = parallel(&ends, threads(), |&end| self.edited(search.member, hunt.up_to(end)));
			self.ask(search, file, Some(Tries { hunt, ends }), programs, rounds);
		}
	}

	fn settle(&self, search: &Arc<Search>, broken: Option<Broken>, rounds: &Rounds) {
		let mut progress = search.progress.lock().unwrap();
		progress.broken.extend(broken);
		progress.open -= 1;
		if progress.open > 0 {
			return;
		}
		let broken = std::mem::take(&mut progress.broken);
		let mut found = keys_of(&broken.iter().flat_map(|broken| &broken.blamed).copied().collect());
		found.extend(after_an_optional(&without(&progress.left, &found)));
		progress.left = without(&progress.left, &found);
		progress.asked.clear();
		let is_first = std::mem::replace(&mut progress.is_first, false);
		let (explained, unexplained): (Vec<_>, Vec<_>) = broken.iter().partition(|broken| broken.is_explained);
		let mut files: Vec<FileId> = unexplained.into_iter().map(|broken| broken.file).collect();
		files.retain(|&file| !self.reaching(file, &progress.left).is_empty());
		if !files.is_empty() {
			progress.edited = self.edited(search.member, &progress.left);
			progress.open = 1;
		}
		drop(progress);
		if !files.is_empty() {
			self.search_rest(search, &files, rounds);
		}
		rounds.leave_out(found, search.member, explained.into_iter().map(|broken| broken.file), is_first);
		self.check_again(rounds);
	}

	fn hunt(&self, file: FileId, problems: &[Problem], suspects: &Candidates) -> Hunt {
		let named: Set<&str> = problems.iter().flat_map(|problem| &problem.names).map(String::as_str).collect();
		let words: Set<&str> = words_in(self.crew.world.files.text(file)).collect();
		let is_likely = |candidate: &&'static Candidate| {
			candidate.key.file == file || named.contains(candidate.name) || words.contains(candidate.name)
		};
		let reaching = self.reaching(file, suspects);
		let mut ordered = suspects.clone();
		ordered.sort_by_key(|candidate| (!reaching.contains(&candidate.key), !is_likely(candidate)));
		Hunt::new(ordered, reaching.len())
	}
}
