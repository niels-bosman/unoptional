use crate::finding::{Finding, Status};
use crate::recall::{Reader, Writer};

pub(super) fn write(to: &mut Writer, finding: &Finding) {
	for text in [finding.kind, finding.name, finding.owner, finding.never_passed, &finding.file, &finding.advice] {
		to.text(text);
	}
	for number in [finding.line, finding.column, finding.callers] {
		to.number(number as u64);
	}
	to.all(finding.passed_at.iter(), |to, place| to.text(place));
	to.number(u64::from(finding.status == Status::Fixable));
}

pub(super) fn read(from: &mut Reader) -> Option<Finding> {
	let (kind, name, owner, never_passed) = (from.text()?, from.text()?, from.text()?, from.text()?);
	let (file, advice) = (from.text()?, from.text()?);
	let (line, column, callers) = (from.number()?, from.number()?, from.number()?);
	Some(Finding {
		kind,
		name,
		owner,
		never_passed,
		file: file.to_owned(),
		line: line as usize,
		column: column as usize,
		callers: callers as usize,
		passed_at: from.all(|from| from.text().map(str::to_owned))?,
		advice: advice.to_owned(),
		status: if from.number()? == 1 { Status::Fixable } else { Status::Manual },
	})
}
