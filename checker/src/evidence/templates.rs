use rustc_hash::FxHashMap;
use tsrs_ast::SourceFile;
use tsrs_core::P;

use super::ledger::Ledger;
use super::receivers::Receiver;
use crate::facts::{Key, Set};
use crate::syntax::N;

pub struct Template {
	start: usize,
	end: usize,
	text: &'static str,
	pub is_in_other_file: bool,
}

pub enum Tag {
	Opening,
	Closing,
	None,
}

fn is_part_of_name(byte: u8) -> bool {
	byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'$'
}

impl Template {
	pub fn of(file: P<SourceFile>) -> Template {
		let text = if file.get().file_name().ends_with(".vue") { file.get().original_text() } else { "" };
		let start = text.find("<template");
		let Some(start) = start else { return Template { start: 0, end: 0, text: "", is_in_other_file: false } };
		let attributes = text[start..].split('>').next().unwrap_or_default().split_whitespace();
		Template {
			start,
			end: text.rfind("</template").unwrap_or(0).max(start),
			text,
			is_in_other_file: attributes.skip(1).any(|attribute| attribute.starts_with("src=")),
		}
	}

	pub fn exists(&self) -> bool {
		!self.text.is_empty()
	}

	pub fn tag_at(&self, position: u32) -> Tag {
		let position = position as usize;
		if position <= self.start || position >= self.end {
			return Tag::None;
		}
		match &self.text.as_bytes()[position.saturating_sub(2)..position] {
			[b'<', b'/'] => Tag::Closing,
			[.., b'<'] => Tag::Opening,
			_ => Tag::None,
		}
	}

	pub fn counts_every_mention(&self, name: &str, known: &Set<u32>) -> bool {
		let bytes = self.text.as_bytes();
		self.text[self.start..self.end].match_indices(name).all(|(at, _)| {
			let at = self.start + at;
			let is_inside_name =
				at.checked_sub(1).is_some_and(|before| is_part_of_name(bytes[before]) || bytes[before] == b'/')
					|| bytes.get(at + name.len()).is_some_and(|&byte| is_part_of_name(byte));
			is_inside_name || u32::try_from(at).is_ok_and(|at| known.contains(&at))
		})
	}
}

pub type Mentions = FxHashMap<Key, (Set<u32>, Set<&'static str>)>;

pub fn note_mentions(mentions: &mut Mentions, receivers: &[Receiver], name: N, start: u32) {
	for receiver in receivers.iter().filter(|receiver| !receiver.is_component) {
		let (starts, spelled) = mentions.entry(receiver.key).or_default();
		starts.insert(start);
		spelled.insert(name.text());
	}
}

pub fn record_hidden_uses(mentions: Mentions, template: &Template, ledger: &mut Ledger) {
	for (receiver, (starts, names)) in mentions {
		if !names.iter().all(|name| template.counts_every_mention(name, &starts)) {
			ledger.passed_around_receivers.insert(receiver);
		}
	}
}
