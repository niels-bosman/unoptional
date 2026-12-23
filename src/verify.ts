import type { Diagnostic } from 'typescript/sync'
import type { Candidate } from './candidates.ts'
import type { Edit, Project } from './compiler.ts'

type Verification = {
	/** Opens the project with the given edits applied in memory. */
	open: (edits: Edit[]) => Project
	files: string[]
}

const identify = ({ code, fileName, pos }: Diagnostic) => `${fileName}:${pos}:${code}`

const messagesOf = ({ messageChain = [], text }: Diagnostic): string[] => [text, ...messageChain.flatMap(messagesOf)]

/** `limit` in "'options.limit' is possibly 'undefined'", and `a` and `b` in "… properties from type 'Box': a, b". */
const namesIn = (message: string) => {
	const quoted = [...message.matchAll(/'([\w$.]+)'/g)].flatMap(([, name]) => name!.split('.'))
	const listed = /': ([\w$, ]+)/.exec(message)?.[1]?.split(', ') ?? []

	return [...quoted, ...listed]
}

/** The candidates that a type error points at, by position or else by name. */
const blame = (error: Diagnostic, candidates: Candidate[]): Candidate[] => {
	const places = [error, ...(error.relatedInformation ?? [])]
	const pointedAt = candidates.filter(({ edit, file, start }) =>
		places.some(({ fileName, pos }) => edit && fileName === file && pos >= start && pos <= edit.end),
	)

	if (pointedAt.length > 0) {
		return pointedAt
	}
	const names = new Set(messagesOf(error).flatMap(namesIn))
	const named = candidates.filter(({ name }) => names.has(name))

	if (named.length > 0) {
		return named
	}
	// Inside a function, its own parameter is the likely cause. A wrong guess only hides a finding.
	const { fileName, pos } = error

	return candidates.filter(({ file, start }) => file === fileName && start < pos).slice(-1)
}

/**
 * Makes candidates required, in memory, and lets TypeScript judge the result. The verifier returns the
 * candidates that cause a new type error, so nothing is reported that would not compile.
 */
export const createVerifier = ({ files, open }: Verification) => {
	const known = new Map<string, Set<string>>()

	const errorsWith = (candidates: Candidate[], among: string[]) => {
		const project = open(candidates.flatMap(({ edit }) => edit ?? []))
		const errors = project.errorsIn(among)

		project.dispose()

		return errors
	}

	const newErrors = (candidates: Candidate[], among: string[]) => {
		const errors = candidates.length > 0 ? errorsWith(candidates, among) : []
		const unknown = [...new Set(errors.map(({ fileName }) => fileName ?? ''))].filter(file => !known.has(file))

		if (unknown.length > 0) {
			// Edits keep every offset in place, so an error that was already there has the same position.
			const before = Map.groupBy(errorsWith([], unknown), ({ fileName }) => fileName ?? '')

			for (const file of unknown) {
				known.set(file, new Set(before.get(file)?.map(identify)))
			}
		}

		return errors.filter(error => !known.get(error.fileName ?? '')?.has(identify(error)))
	}

	/** Finds candidates to drop until the given files have no new errors. */
	const search = (candidates: Candidate[], among: string[], errors = newErrors(candidates, among)): Candidate[] => {
		if (errors.length === 0 || candidates.length === 1) {
			return errors.length === 0 ? [] : candidates
		}
		const blamed = new Set(errors.flatMap(error => blame(error, candidates)))

		if (blamed.size > 0) {
			return [
				...blamed,
				...search(
					candidates.filter(candidate => !blamed.has(candidate)),
					among,
				),
			]
		}
		const middle = Math.ceil(candidates.length / 2)

		return [...search(candidates.slice(0, middle), among), ...search(candidates.slice(middle), among)]
	}

	return (candidates: Candidate[]): Set<Candidate> => {
		const breaking = new Set<Candidate>()

		for (;;) {
			const rest = candidates.filter(candidate => candidate.edit && !breaking.has(candidate))
			const errors = newErrors(rest, files)

			if (errors.length === 0) {
				return breaking
			}
			// Repair the files with errors first. Only then is it worth checking every file again.
			const broken = [...new Set(errors.map(({ fileName }) => fileName ?? ''))]

			for (const candidate of search(rest, broken, errors)) {
				breaking.add(candidate)
			}
		}
	}
}
