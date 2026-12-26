use tsrs_ast::SourceFile;
use tsrs_core::P;

use super::Lane;
use crate::facts::Set;
use crate::recall::Place;
use crate::syntax::*;
use crate::workspace::is_outside;

impl Lane {
	pub fn note_asks<R>(&mut self, visited: P<SourceFile>, work: impl FnOnce(&mut Lane) -> R) -> (R, Set<Place>) {
		self.visited = Some(visited);
		let result = work(self);
		self.visited = None;
		(result, std::mem::take(&mut self.asked))
	}

	pub(super) fn note(&mut self, node: N) {
		let Some(visited) = self.visited else { return };
		let file = file_of(node);
		if file != visited && !is_outside(file.get().file_name()) {
			let statement = statement_at(file, offset(node.pos()));
			self.asked.insert((self.files.id(file), statement as u32));
		}
	}
}
