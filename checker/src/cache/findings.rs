use crate::finding::{Finding, Status};
use crate::recall::{Reader, Writer};

pub(super) fn write(to: &mut Writer, finding: &Finding) {
	for text in [finding.kind, finding.name, &finding.file, &finding.advice] {
		to.text(text);
	}
	for number in [finding.line, finding.column, finding.callers] {
		to.number(number as u64);
	}
	to.number(u64::from(finding.status == Status::Fixable));
}

pub(super) fn read(from: &mut Reader) -> Option<Finding> {
	let (kind, name, file, advice) = (from.text()?, from.text()?, from.text()?, from.text()?);
	let (line, column, callers) = (from.number()?, from.number()?, from.number()?);
	Some(Finding {
		kind,
		name,
		file: file.to_owned(),
		line: line as usize,
		column: column as usize,
		callers: callers as usize,
		advice: advice.to_owned(),
		status: if from.number()? == 1 { Status::Fixable } else { Status::Manual },
	})
}
