import type { Problem, Project } from '../compiler/index.ts'
import type { Candidate } from '../evidence/index.ts'
import { wordsIn } from '../syntax.ts'
import { blame } from './blame.ts'

type Inquiry = { problems: Problem[]; suspects: Candidate[]; trusted: Candidate[] }
type Scene = { project: Project; files: string[]; read: (file: string) => string }

const filesToSearch = (problems: Problem[], candidates: Candidate[], files: string[]) => {
	const edited = new Set(problems.some(({ isTooDeep }) => isTooDeep) ? candidates.map(({ file }) => file) : [])

	return [...new Set([...problems.map(({ file }) => file), ...files.filter(file => edited.has(file))])]
}

const without = (candidates: Candidate[], left: ReadonlySet<Candidate>) =>
	candidates.filter(candidate => !left.has(candidate))

const split = (candidates: Candidate[], isLikely: (candidate: Candidate) => boolean) => {
	const { likely = [], unlikely = [] } = Object.groupBy(candidates, candidate =>
		isLikely(candidate) ? 'likely' : 'unlikely',
	)
	const middle = Math.ceil(candidates.length / 2)

	return likely.length > 0 && unlikely.length > 0
		? ([likely, unlikely] as const)
		: ([candidates.slice(0, middle), candidates.slice(middle)] as const)
}

export const findBreaking = ({ files, project, read }: Scene, candidates: Candidate[]): Candidate[] => {
	const loaded = new Set(project.fileNames)
	const present = files.filter(file => loaded.has(file))

	const mentionedIn = (problems: Problem[]) => {
		const broken = new Set(problems.map(({ file }) => file))
		const words = new Set([...broken].flatMap(file => [...wordsIn(read(file))]))

		return ({ file, name }: Candidate) => broken.has(file) || words.has(name)
	}

	const problemsWith = (required: Candidate[], files: string[]) =>
		project.problemsAfter(
			required.flatMap(({ blanks }) => blanks),
			files,
		)

	const search = ({ problems, suspects, trusted }: Inquiry): Candidate[] => {
		if (problems.length === 0 || suspects.length < 2) {
			return problems.length === 0 ? [] : suspects
		}
		const files = filesToSearch(problems, [...trusted, ...suspects], present)

		const check = (next: Candidate[], known: Candidate[]) =>
			search({ problems: problemsWith([...known, ...next], files), suspects: next, trusted: known })

		const blamed = new Set(problems.flatMap(problem => blame(problem, suspects)))

		if (blamed.size > 0) {
			return [...blamed, ...check(without(suspects, blamed), trusted)]
		}
		const [first, second] = split(suspects, mentionedIn(problems))
		const breaking = check(first, trusted)
		const known = [...trusted, ...without(first, new Set(breaking))]

		return breaking.length === 0
			? search({ problems, suspects: second, trusted: known })
			: [...breaking, ...check(second, known)]
	}

	return search({ problems: problemsWith(candidates, present), suspects: candidates, trusted: [] })
}
