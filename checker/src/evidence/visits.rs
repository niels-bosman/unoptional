use super::ledger::Ledger;
use super::overview::micros_for;
use super::stages::Case;
use super::survey::Survey;
use crate::facts::Key;
use crate::lane::Lane;
use crate::recall::{Facts, Marks, Prints, Recall, Writer};
use crate::syntax::node_at;
use crate::threads::{parallel, threads};

#[derive(Clone, Copy)]
pub enum Stage {
	Link,
	Supplies,
	Trust,
	Faked,
	Poured,
	Holders,
	Handed,
	Read,
}

pub struct Inputs<'a> {
	pub stage: Stage,
	pub facts: &'a dyn Fn(&Marks) -> Facts,
	pub write: &'a (dyn Fn(&mut Writer, usize, &Survey) + Sync),
	pub still_holds: &'a (dyn Fn(&Ledger) -> bool + Sync),
}

struct Prompt<'a> {
	survey: &'a Survey,
	print: Option<u128>,
}

fn relevant(surveys: &[Vec<Survey>], is_relevant: impl Fn(usize, &Survey) -> bool + Sync) -> Vec<Vec<&Survey>> {
	let chunks: Vec<(usize, &[Survey])> =
		surveys.iter().enumerate().flat_map(|(member, own)| own.chunks(64).map(move |chunk| (member, chunk))).collect();
	let found = parallel(&chunks, threads(), |(member, chunk)| {
		(*member, chunk.iter().filter(|survey| is_relevant(*member, survey)).collect::<Vec<_>>())
	});
	let mut chosen: Vec<Vec<&Survey>> = surveys.iter().map(|_| Vec::new()).collect();
	for (member, own) in found {
		chosen[member].extend(own);
	}
	chosen
}

impl Case<'_> {
	fn recalled<'b>(
		&self,
		recall: &Recall,
		prints: &[Option<Prints>],
		chosen: &[Vec<&'b Survey>],
		Inputs { stage, write, still_holds, .. }: &Inputs,
	) -> (Vec<Ledger>, Vec<Vec<Prompt<'b>>>) {
		let files = self.crew.world.files;
		let chunks: Vec<_> = (0..)
			.zip(prints)
			.filter_map(|(member, prints)| Some((member, prints.as_ref()?)))
			.flat_map(|(member, prints)| chosen[member].chunks(64).map(move |chunk| (member, prints, chunk)))
			.collect();
		let found = parallel(&chunks, threads(), |(member, prints, chunk)| {
			let (mut known, mut unknown) = (Ledger::default(), Vec::new());
			let program = self.crew.members[*member].project.program;
			for &survey in *chunk {
				let print = prints.of(survey.id).map(|mut print| {
					print.number(*stage as u64);
					write(&mut print, *member, survey);
					print.print()
				});
				let node = |key: Key| node_at(program.get_source_file(files.name(key.file))?, key);
				let ledger = print.and_then(|print| {
					recall.store.recall(print, |from| {
						prints.still_hold(from, &recall.marks)?;
						Ledger::recall(from, &recall.marks, node).filter(|ledger| still_holds(ledger))
					})
				});
				match ledger {
					Some(ledger) => known.absorb(ledger),
					None => unknown.push(Prompt { survey, print }),
				}
			}
			(*member, known, unknown)
		});
		let mut left: Vec<Vec<Prompt>> = chosen.iter().map(|_| Vec::new()).collect();
		let mut ledgers = Vec::new();
		for (member, known, unknown) in found {
			ledgers.push(known);
			left[member].extend(unknown);
		}
		(ledgers, left)
	}

	pub(super) fn visit(
		&self,
		(micros_to_warm_up, micros_per_kb): (u64, u64),
		is_relevant: impl Fn(usize, &Survey) -> bool + Sync,
		inputs: Inputs,
		record: impl Fn(&mut Lane, usize, &Survey, &mut Ledger) + Sync,
	) -> Vec<Ledger> {
		let chosen = relevant(&self.surveys, is_relevant);
		let recall = self.crew.recall.as_ref();
		let prints: Vec<Option<Prints>> = recall.map_or_else(Vec::new, |recall| {
			let facts = (inputs.facts)(&recall.marks);
			let members: Vec<usize> = (0..chosen.len()).collect();
			let is_asked = |member: usize| !chosen[member].is_empty();
			parallel(&members, threads(), |&member| is_asked(member).then(|| recall.prints(member, &facts)))
		});
		let (mut ledgers, left) = match recall {
			Some(recall) => self.recalled(recall, &prints, &chosen, &inputs),
			None => {
				let prompts = |own: Vec<_>| own.into_iter().map(|survey| Prompt { survey, print: None }).collect();
				(Vec::new(), chosen.into_iter().map(prompts).collect())
			}
		};
		ledgers.extend(self.crew.visit(
			&left,
			|prompt| prompt.survey.id,
			(micros_to_warm_up, |prompt| micros_for(prompt.survey, micros_per_kb)),
			|lane, member, prompt, ledger| {
				let prints = prints.get(member).and_then(Option::as_ref);
				let Some(((recall, print), prints)) = recall.zip(prompt.print).zip(prints) else {
					return record(lane, member, prompt.survey, ledger);
				};
				let (mut own, mut kept) = (Ledger::default(), Writer::default());
				let ((), asked) =
					lane.note_asks(prompt.survey.file, |lane| record(lane, member, prompt.survey, &mut own));
				if prints.keep_asked(&asked, &mut kept, &recall.marks).is_some() {
					own.keep(&mut kept, &recall.marks);
					recall.store.keep(print, kept);
				}
				ledger.absorb(own);
			},
		));
		ledgers
	}
}
