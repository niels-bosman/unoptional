import type { Diagnostic } from 'typescript/sync'
import type { Project } from '../compiler/index.ts'
import type { Candidate } from '../evidence/index.ts'
import { wordsIn } from '../syntax.ts'
import { blame } from './blame.ts'

const identityOf = ({ code, fileName, pos }: Diagnostic) => `${fileName}:${pos}:${code}`

const TYPE_IS_TOO_DEEP = 2589

const isTooDeep = ({ code }: Diagnostic) => code === TYPE_IS_TOO_DEEP

const filesWith = (errors: readonly Diagnostic[]) => errors.map(({ fileName = '' }) => fileName)

const filesToSearch = (errors: readonly Diagnostic[], candidates: Candidate[], files: string[]) => {
	const edited = new Set(errors.some(isTooDeep) ? candidates.map(({ file }) => file) : [])

	return [...new Set([...filesWith(errors), ...files.filter(file => edited.has(file))])]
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

type Inquiry = { errors: Diagnostic[]; suspects: Candidate[]; trusted: Candidate[] }

export type KnownErrors = Map<string, Set<string>>

export type Scene = {
	project: Project
	files: string[]
	errorsBefore: KnownErrors
	read: (file: string) => string
}

export const createFindBreaking = ({ errorsBefore, files, project, read }: Scene) => {
	const loaded = new Set(project.fileNames)
	const present = files.filter(file => loaded.has(file))

	const mentionedIn = (errors: Diagnostic[]) => {
		const broken = new Set(filesWith(errors))
		const words = new Set([...broken].flatMap(file => [...wordsIn(read(file))]))

		return ({ file, name }: Candidate) => broken.has(file) || words.has(name)
	}

	const isNew = (error: Diagnostic) => {
		const { fileName = '' } = error
		const known = errorsBefore.get(fileName) ?? new Set(project.errorsIn([fileName]).map(identityOf))

		errorsBefore.set(fileName, known)

		return !known.has(identityOf(error))
	}

	const newErrors = (candidates: Candidate[], files: string[]) =>
		candidates.length === 0
			? []
			: project
					.errorsWithout(
						candidates.flatMap(({ blanks }) => blanks),
						files,
					)
					.filter(isNew)

	const search = ({ errors, suspects, trusted }: Inquiry): Candidate[] => {
		if (errors.length === 0 || suspects.length < 2) {
			return errors.length === 0 ? [] : suspects
		}
		const files = filesToSearch(errors, [...trusted, ...suspects], present)

		const check = (next: Candidate[], known: Candidate[]) =>
			search({ errors: newErrors([...known, ...next], files), suspects: next, trusted: known })

		const blamed = new Set(errors.flatMap(error => blame(error, suspects)))

		if (blamed.size > 0) {
			return [...blamed, ...check(without(suspects, blamed), trusted)]
		}
		const [first, second] = split(suspects, mentionedIn(errors))
		const breaking = check(first, trusted)
		const known = [...trusted, ...without(first, new Set(breaking))]

		return breaking.length === 0
			? search({ errors, suspects: second, trusted: known })
			: [...breaking, ...check(second, known)]
	}

	return (candidates: Candidate[]) =>
		search({ errors: newErrors(candidates, present), suspects: candidates, trusted: [] }).map(({ key }) => key)
}
