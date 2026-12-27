use crate::recall::{Reader, Writer};
use crate::skipped::{ConfigProblem, Skipped, UncheckedPackage};

pub(super) fn write(to: &mut Writer, skipped: &Skipped) {
	to.all(skipped.packages.iter(), |to, package| {
		to.text(&package.name);
		to.text(&package.manifest);
		to.all(package.publish_fields.iter(), |to, field| to.text(field));
		to.all(package.files.iter(), |to, file| to.text(file));
	});
	to.all(skipped.configs.iter(), |to, ConfigProblem { config, problem }| {
		to.text(config);
		to.text(problem);
	});
}

fn read_package(from: &mut Reader) -> Option<UncheckedPackage> {
	Some(UncheckedPackage {
		name: from.text()?.to_owned(),
		manifest: from.text()?.to_owned(),
		publish_fields: from.all(Reader::text)?,
		files: from.all(|from| from.text().map(str::to_owned))?,
	})
}

pub(super) fn read(from: &mut Reader) -> Option<Skipped> {
	Some(Skipped {
		packages: from.all(read_package)?,
		configs: from
			.all(|from| Some(ConfigProblem { config: from.text()?.to_owned(), problem: from.text()?.to_owned() }))?,
	})
}
