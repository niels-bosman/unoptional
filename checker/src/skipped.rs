use std::cmp::Reverse;

use crate::evidence::Withheld;
use crate::workspace::World;

pub struct ConfigProblem {
	pub config: String,
	pub problem: String,
}

pub struct UncheckedPackage {
	pub name: String,
	pub manifest: String,
	pub publish_fields: Vec<&'static str>,
	pub files: Vec<String>,
}

pub struct Skipped {
	pub packages: Vec<UncheckedPackage>,
	pub configs: Vec<ConfigProblem>,
}

impl Skipped {
	pub fn describe(withheld: &Withheld, configs: Vec<ConfigProblem>, world: &World) -> Skipped {
		let relative = |file: &str| world.workspace.relative(file).to_owned();
		let packages = withheld.iter().map(|(folder, files)| {
			let manifest = world.workspace.manifest_in(folder);
			UncheckedPackage {
				name: manifest.name.clone(),
				manifest: relative(&format!("{folder}/package.json")),
				publish_fields: manifest.publish_fields.clone(),
				files: files.iter().map(|&file| relative(world.files.name(file))).collect(),
			}
		});
		Skipped { packages: packages.collect(), configs }
	}

	pub fn within(mut self, is_covered: impl Fn(&str) -> bool) -> Skipped {
		for package in &mut self.packages {
			package.files.retain(|file| is_covered(file));
		}
		self.packages.retain(|package| !package.files.is_empty());
		self.packages.sort_by_key(|package| Reverse(package.files.len()));
		self
	}
}
