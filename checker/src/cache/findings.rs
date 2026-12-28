use crate::finding::{Finding, Status};
use crate::recall::{Reader, Writer};
use crate::tried::Tried;

const MANUAL: u64 = 0;

const FIXABLE: u64 = 1;

const WARNING: u64 = 2;

pub(super) fn write(to: &mut Writer, finding: &Finding) {
	for text in [finding.kind, finding.name, finding.owner, finding.never_passed, &finding.file, &finding.advice] {
		to.text(text);
	}
	for number in [finding.line, finding.column, finding.callers] {
		to.number(number as u64);
	}
	for places in [&finding.passed_at, &finding.needed_at, &finding.types_from] {
		to.all(places.iter(), |to, place| to.text(place));
	}
	to.number(match finding.status {
		Status::Fixable => FIXABLE,
		Status::Warning => WARNING,
		_ => MANUAL,
	});
}

pub(super) fn read(from: &mut Reader) -> Option<Finding> {
	let (kind, name, owner, never_passed) = (from.text()?, from.text()?, from.text()?, from.text()?);
	let (file, advice) = (from.text()?, from.text()?);
	let (line, column, callers) = (from.number()?, from.number()?, from.number()?);
	Some(Finding {
		kind,
		name,
		owner,
		file: file.to_owned(),
		line: line as usize,
		column: column as usize,
		callers: callers as usize,
		passed_at: from.all(|from| from.text().map(str::to_owned))?,
		needed_at: from.all(|from| from.text().map(str::to_owned))?,
		types_from: from.all(|from| from.text().map(str::to_owned))?,
		never_passed,
		advice: advice.to_owned(),
		status: match from.number()? {
			FIXABLE => Status::Fixable,
			WARNING => Status::Warning,
			_ => Status::Manual,
		},
	})
}

pub(super) fn write_tried(to: &mut Writer, tried: &Tried) {
	for places in [&tried.together, &tried.stuck] {
		to.all(places.iter(), |to, &at| to.number(at as u64));
	}
}

pub(super) fn read_tried(from: &mut Reader) -> Option<Tried> {
	let mut places = || from.all(|from| from.number().map(|at| at as usize));
	Some(Tried { together: places()?, stuck: places()? })
}
