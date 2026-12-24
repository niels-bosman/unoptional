use std::hash::Hash;

use rustc_hash::{FxHashMap, FxHashSet};

use super::Set;

pub type Relation<A, B> = FxHashMap<A, FxHashSet<B>>;

pub fn relate<A: Eq + Hash, B: Eq + Hash>(relation: &mut Relation<A, B>, from: A, to: B) {
	relation.entry(from).or_default().insert(to);
}

pub fn related<'a, A: Eq + Hash, B>(relation: &'a Relation<A, B>, from: &A) -> impl Iterator<Item = &'a B> {
	relation.get(from).into_iter().flatten()
}

pub fn merge<A: Eq + Hash, B: Eq + Hash>(target: &mut Relation<A, B>, source: Relation<A, B>) {
	for (from, to) in source {
		let known = target.entry(from).or_default();
		if known.is_empty() {
			*known = to;
		} else {
			known.extend(to);
		}
	}
}

pub fn follow_all<'a, T: Eq + Hash + Copy + 'a>(
	starts: impl IntoIterator<Item = T>,
	relation: &'a Relation<T, T>,
) -> Set<T> {
	let mut queue: Vec<T> = Vec::new();
	let mut reached = Set::default();
	for start in starts {
		if reached.insert(start) {
			queue.push(start);
		}
	}
	while let Some(from) = queue.pop() {
		for &to in related(relation, &from) {
			if reached.insert(to) {
				queue.push(to);
			}
		}
	}
	reached
}
