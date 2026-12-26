use rustc_hash::FxHashMap;

use super::candidates::{Candidate, Role};
use super::index::Index;
use super::ledger::Ledger;
use super::reach::Parts;
use super::receivers::Receiver;
use super::survey::Survey;
use crate::facts::{Key, Set};
use crate::lane::Definition;
use crate::recall::{Facts, Kept, Marks, Reader, Writer};
use crate::syntax::N;

macro_rules! kept_fields {
	($($field:ident),*) => {
		impl Ledger {
			pub fn keep(&self, to: &mut Writer, marks: &Marks) {
				$(self.$field.keep(to, marks);)*
				self.sources.keys().copied().collect::<Set<Key>>().keep(to, marks);
			}

			pub fn recall(from: &mut Reader, marks: &Marks, node_at: impl Fn(Key) -> Option<N>) -> Option<Ledger> {
				$(let $field = Kept::recall(from, marks)?;)*
				let sources = Set::<Key>::recall(from, marks)?;
				let source = |key: Key| Some((key, Definition { key, node: node_at(key.of_node())? }));
				Some(Ledger { $($field,)* sources: sources.into_iter().map(source).collect::<Option<_>>()? })
			}
		}
	};
}

kept_fields!(
	receivers_by_arriving_type,
	uses_by_receiver,
	suppliers_by_candidate,
	markup_suppliers_by_candidate,
	mentions_by_type,
	types_poured,
	names_by_exported_type,
	reexports_by_file,
	fed_by_source,
	fed_by_package,
	holders_by_parameter,
	offers,
	omitted_candidates,
	omitted_by_tests,
	expected_missing,
	types_from,
	exported_receivers,
	passed_around_receivers,
	leaked_receivers,
	handed_out_receivers,
	distrusted_types,
	open_modules,
	imported_files,
	accessed_names,
	names_used_outside,
	names_used_untyped,
	names_near_unresolved_imports,
	members_named_aside,
	unset_names,
	names_offered,
	names_withheld
);

fn describe_candidate(candidate: &Candidate, to: &mut Writer, marks: &Marks) {
	candidate.key.keep(to, marks);
	candidate.declaration.keep(to, marks);
	to.number(candidate.proof.about as u64);
	to.number(u64::from(candidate.proof.against_null));
	if let Role::Parameter { index, .. } = candidate.role {
		to.number(index as u64);
	}
}

type Parameters = FxHashMap<Key, Vec<&'static Candidate>>;

fn describe_receiver(receiver: &Receiver, parameters: &Parameters, marks: &Marks) -> Writer {
	let Receiver { key, name, root, owner, is_traceable, is_component, is_member } = receiver;
	let mut fact = Writer::default();
	key.keep(&mut fact, marks);
	fact.text(name);
	fact.text(root.unwrap_or_default());
	fact.text(owner);
	for mark in [*is_traceable, *is_component, *is_member] {
		fact.number(u64::from(mark));
	}
	for candidate in parameters.get(key).into_iter().flatten() {
		describe_candidate(candidate, &mut fact, marks);
	}
	fact
}

pub fn facts_in(index: &Index, marks: &Marks) -> Facts {
	let mut facts = Facts::default();
	let mut parameters = Parameters::default();
	for candidate in index.candidates.iter() {
		if let Role::Parameter { receiver, .. } = candidate.role {
			parameters.entry(receiver).or_default().push(candidate);
		} else {
			let mut fact = Writer::default();
			describe_candidate(candidate, &mut fact, marks);
			facts.add(candidate.key.file, &fact);
		}
	}
	for own in parameters.values_mut() {
		own.sort_unstable_by_key(|candidate| candidate.key);
	}
	let describe = |receiver: &Receiver| describe_receiver(receiver, &parameters, marks);
	for receiver in index.receivers.values() {
		facts.add(receiver.key.file, &describe(receiver));
	}
	for (declaration, receivers) in &index.receivers_by_declaration {
		for receiver in receivers.iter().filter_map(|key| index.receivers.get(key)) {
			let mut fact = Writer::default();
			declaration.keep(&mut fact, marks);
			fact.fixed(describe(receiver).print().to_le_bytes());
			facts.add(declaration.file, &fact);
		}
	}
	facts
}

pub fn facts_about(types: &Set<Key>, marks: &Marks) -> Facts {
	let mut facts = Facts::default();
	for key in types {
		let mut fact = Writer::default();
		key.keep(&mut fact, marks);
		facts.add(key.file, &fact);
	}
	facts
}

pub fn write_names<const N: usize>(to: &mut Writer, survey: &Survey, is_in: [&dyn Fn(&str) -> bool; N]) {
	let mut whole = 0_u128;
	for name in survey.names.keys() {
		let marks = is_in.iter().fold(0, |marks, is_in| marks << 1 | u64::from(is_in(name)));
		if marks != 0 {
			let mut fact = Writer::default();
			fact.number(marks);
			fact.text(name);
			whole = whole.wrapping_add(fact.print());
		}
	}
	to.fixed(whole.to_le_bytes());
}

pub fn write_parts(to: &mut Writer, parts: Parts) {
	match parts {
		Parts::Whole => to.number(0),
		Parts::Statements(statements) => {
			to.number(1);
			to.all(statements.into_iter(), |to, at| to.number(at as u64));
		}
	}
}
