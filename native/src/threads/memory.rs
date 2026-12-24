use tsrs_core::memsplit::process_memory;

const MEMORY_PER_CHECKER: usize = 200 << 20;
const FEWEST_CHECKERS: usize = 2;

pub(super) fn has_room(memory: usize) -> bool {
	process_memory() + MEMORY_PER_CHECKER <= memory
}

pub fn checkers_that_fit(memory: usize) -> usize {
	(memory.saturating_sub(process_memory()) / MEMORY_PER_CHECKER).max(FEWEST_CHECKERS)
}
