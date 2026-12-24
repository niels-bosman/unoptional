use rustc_hash::FxHashMap;

use super::candidates::Candidate;
use super::ledger::Ledger;
use super::receivers::{DeclaredReceiver, Receiver};
use super::survey::Survey;
use crate::facts::{FileId, Key, Relation, Set, merge, relate};
use crate::lane::Definition;
use crate::syntax::{is_handwritten, is_type_declaration};
use crate::workspace::{Files, base_name};

#[derive(Clone)]
pub struct Link {
	pub name: &'static str,
	pub declares: Option<Key>,
	pub targets: &'static [Definition],
}

#[derive(Default)]
pub struct Index {
	pub candidates: FxHashMap<Key, &'static Candidate>,
	pub receivers: FxHashMap<Key, Receiver>,
	pub receivers_by_declaration: Relation<Key, Key>,
	pub receiver_names: Set<&'static str>,
	pub member_names: Set<&'static str>,
	pub type_names: Set<&'static str>,
	pub typed_values: Set<&'static str>,
	pub namespace_names: Set<&'static str>,
	pub reexported: Relation<&'static str, FileId>,
	pub links: Vec<Link>,
	pub holds_sources: bool,
	pub asks_tests: bool,
}

fn receivers_at(
	receivers: &FxHashMap<Key, Receiver>,
	by_declaration: &Relation<Key, Key>,
	definition: &Definition,
) -> Vec<Key> {
	let declared = by_declaration.get(&definition.key).or_else(|| by_declaration.get(&definition.component()?));
	declared.into_iter().flatten().copied().filter(|key| receivers.contains_key(key)).collect()
}

impl Index {
	pub fn receivers_of(&self, definitions: &[Definition]) -> Vec<Receiver> {
		let keys = definitions
			.iter()
			.flat_map(|definition| receivers_at(&self.receivers, &self.receivers_by_declaration, definition));
		keys.map(|key| self.receivers[&key].clone()).collect()
	}

	fn receive(&mut self, ledger: &mut Ledger, declared: &DeclaredReceiver) {
		let receiver = &declared.receiver;
		self.receivers.insert(receiver.key, receiver.clone());
		if declared.is_exported {
			ledger.exported_receivers.insert(receiver.key);
		}
		if declared.is_handed_out {
			ledger.handed_out_receivers.insert(receiver.key);
		}
		if declared.is_leaked {
			ledger.leaked_receivers.insert(receiver.key);
		}
	}

	fn declare(&mut self, receivers: &[DeclaredReceiver], ledger: &mut Ledger) {
		for declared in receivers {
			self.receive(ledger, declared);
			self.receiver_names.insert(declared.receiver.name);
			if declared.receiver.is_member {
				self.member_names.insert(declared.receiver.name);
			}
			if let Some(declaration) = declared.declaration {
				relate(&mut self.receivers_by_declaration, declaration, declared.receiver.key);
			}
		}
	}

	pub fn of_others(&self, candidates: &[&'static Candidate], receivers: &[DeclaredReceiver]) -> Index {
		let mut index = Index {
			candidates: candidates.iter().map(|&candidate| (candidate.key, candidate)).collect(),
			namespace_names: self.namespace_names.clone(),
			links: self.links.clone(),
			holds_sources: true,
			..Index::default()
		};
		index.declare(receivers, &mut Ledger::default());
		index.follow_links();
		index
	}

	pub fn add(&mut self, survey: &Survey, files: &Files, ledger: &mut Ledger) {
		self.candidates.extend(survey.candidates.iter().map(|&candidate| (candidate.key, candidate)));
		self.declare(&survey.receivers, ledger);
		for (node, declared) in &survey.callbacks {
			if is_handwritten(*node, survey.file) {
				self.receive(ledger, declared);
			}
		}
		self.type_names.extend(&survey.type_names);
		self.typed_values.extend(&survey.typed_values);
		for name in &survey.reexported {
			relate(&mut self.reexported, name, survey.id);
		}
		let file_name = files.name(survey.id);
		if let Some(path) = file_name.strip_suffix(".vue") {
			let key = Key::component(survey.id);
			let name = base_name(path);
			let receiver =
				Receiver { key, name, root: None, is_traceable: false, is_component: true, is_member: false };
			self.receivers.insert(key, receiver);
			ledger.exported_receivers.insert(key);
			relate(&mut self.receivers_by_declaration, key, key);
		}
	}

	pub fn absorb(&mut self, other: Index) {
		self.candidates.extend(other.candidates);
		self.receivers.extend(other.receivers);
		merge(&mut self.receivers_by_declaration, other.receivers_by_declaration);
		self.receiver_names.extend(other.receiver_names);
		self.member_names.extend(other.member_names);
		self.type_names.extend(other.type_names);
		self.typed_values.extend(other.typed_values);
		merge(&mut self.reexported, other.reexported);
		self.links.extend(other.links);
	}

	pub fn follow_links(&mut self) {
		let links = std::mem::take(&mut self.links);
		loop {
			let known = self.receivers_by_declaration.len();
			for link in &links {
				for target in link.targets {
					let reached = receivers_at(&self.receivers, &self.receivers_by_declaration, target);
					for key in reached {
						self.receiver_names.insert(link.name);
						if let Some(declaration) = link.declares {
							relate(&mut self.receivers_by_declaration, declaration, key);
						}
					}
					if is_type_declaration(target.node) {
						self.type_names.insert(link.name);
						if link.targets.iter().any(|target| !is_type_declaration(target.node)) {
							self.typed_values.insert(link.name);
						}
					}
					if target.is_file() {
						self.namespace_names.insert(link.name);
					}
				}
			}
			if self.receivers_by_declaration.len() == known {
				break;
			}
		}
		self.links = links;
	}

	pub fn narrow(&self, candidates: &[&'static Candidate], wanted: &Set<Key>) -> Index {
		let receivers: FxHashMap<Key, Receiver> =
			wanted.iter().filter_map(|key| Some((*key, self.receivers.get(key)?.clone()))).collect();
		let mut names: Set<&'static str> = receivers.values().map(|receiver| receiver.name).collect();
		let leads_to_wanted = |link: &&Link| {
			link.targets
				.iter()
				.any(|target| !receivers_at(&receivers, &self.receivers_by_declaration, target).is_empty())
		};
		let links: Vec<Link> = self.links.iter().filter(leads_to_wanted).cloned().collect();
		names.extend(links.iter().map(|link| link.name));
		Index {
			candidates: candidates.iter().map(|&candidate| (candidate.key, candidate)).collect(),
			receivers,
			receivers_by_declaration: self
				.receivers_by_declaration
				.iter()
				.filter(|(_, keys)| keys.iter().any(|key| wanted.contains(key)))
				.map(|(declaration, keys)| (*declaration, keys.clone()))
				.collect(),
			receiver_names: names.iter().copied().filter(|name| self.receiver_names.contains(name)).collect(),
			member_names: names.iter().copied().filter(|name| self.member_names.contains(name)).collect(),
			namespace_names: self.namespace_names.clone(),
			links,
			..Index::default()
		}
	}

	pub fn names_among(&self, loaded: &Set<FileId>) -> Set<&'static str> {
		let own = self.receivers.values().filter(|receiver| loaded.contains(&receiver.key.file));
		let linked = self.links.iter().filter(|link| {
			link.targets.iter().any(|target| {
				receivers_at(&self.receivers, &self.receivers_by_declaration, target)
					.iter()
					.any(|key| loaded.contains(&key.file))
			})
		});
		let names = own.map(|receiver| receiver.name).chain(linked.map(|link| link.name));
		names.filter(|name| self.receiver_names.contains(name)).collect()
	}
}
