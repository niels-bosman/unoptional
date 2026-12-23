import type { Diagnostic } from 'typescript/sync'
import type { Project } from '../compiler/index.ts'
import type { Candidate } from '../evidence/index.ts'
import { blame } from './blame.ts'

const identityOf = ({ code, fileName, pos }: Diagnostic) => `${fileName}:${pos}:${code}`

const filesWith = (errors: readonly Diagnostic[]) => [...new Set(errors.map(({ fileName = '' }) => fileName))]

export type Verifier = ReturnType<typeof createVerifier>

export const createVerifier = (project: Project) => {
	const present = new Set(project.fileNames)
	const errorsBefore = new Map<string, Set<string>>()

	const isNew = (error: Diagnostic) => {
		const { fileName = '' } = error
		const known = errorsBefore.get(fileName) ?? new Set(project.errorsIn([fileName]).map(identityOf))

		errorsBefore.set(fileName, known)

		return !known.has(identityOf(error))
	}

	const newErrors = (candidates: Candidate[], files: string[]) =>
		candidates.length === 0
			? []
			: project.withBlanks(
					candidates.flatMap(({ blanks }) => blanks),
					edited => edited.errorsIn(files).filter(isNew),
				)

	const search = (candidates: Candidate[], files: string[], errors: Diagnostic[]): Candidate[] => {
		if (errors.length === 0 || candidates.length === 1) {
			return errors.length === 0 ? [] : candidates
		}
		const blamed = new Set(errors.flatMap(error => blame(error, candidates)))
		const searchIn = (rest: Candidate[]) => search(rest, files, newErrors(rest, files))

		if (blamed.size > 0) {
			return [...blamed, ...searchIn(candidates.filter(candidate => !blamed.has(candidate)))]
		}
		const middle = Math.ceil(candidates.length / 2)

		return [...searchIn(candidates.slice(0, middle)), ...searchIn(candidates.slice(middle))]
	}

	return {
		findBreaking: (candidates: Candidate[], files: string[]) => {
			const errors = newErrors(
				candidates,
				files.filter(file => present.has(file)),
			)

			return search(candidates, filesWith(errors), errors).map(({ key }) => key)
		},
	}
}
