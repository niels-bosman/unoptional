import type { Problem } from '../compiler/index.ts'
import type { Candidate } from '../evidence/index.ts'

const atPlace = ({ places }: Problem, candidates: Candidate[]) =>
	candidates.filter(({ blanks, file, start }) =>
		places.some(
			place => place.file === file && place.position >= start && blanks.some(({ end }) => place.position <= end),
		),
	)

const byName = ({ names }: Problem, candidates: Candidate[]) => candidates.filter(({ name }) => names.includes(name))

const lastBefore = ({ file, position }: Problem, candidates: Candidate[]) =>
	candidates.filter(candidate => candidate.file === file && candidate.start < position).slice(-1)

export const blame = (problem: Problem, candidates: Candidate[]): Candidate[] =>
	[atPlace, byName, lastBefore].map(find => find(problem, candidates)).find(found => found.length > 0) ?? []
