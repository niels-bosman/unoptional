import type { Diagnostic } from 'typescript/sync'
import type { Candidate } from '../evidence/index.ts'

const messagesOf = ({ messageChain = [], text }: Diagnostic): string[] => [text, ...messageChain.flatMap(messagesOf)]

const namesIn = (message: string) => {
	const quoted = [...message.matchAll(/'([\w$.]+)'/g)].flatMap(([, name = '']) => name.split('.'))
	const [, listed = ''] = /': ([\w$, ]+)/.exec(message) ?? []

	return [...quoted, ...listed.split(', ')]
}

const atPlace = (error: Diagnostic, candidates: Candidate[]) => {
	const places = [error, ...(error.relatedInformation ?? [])]

	return candidates.filter(({ blanks, file, start }) =>
		places.some(({ fileName, pos }) => fileName === file && pos >= start && blanks.some(({ end }) => pos <= end)),
	)
}

const byName = (error: Diagnostic, candidates: Candidate[]) => {
	const names = new Set(messagesOf(error).flatMap(namesIn))

	return candidates.filter(({ name }) => names.has(name))
}

const lastBefore = ({ fileName, pos }: Diagnostic, candidates: Candidate[]) =>
	candidates.filter(({ file, start }) => file === fileName && start < pos).slice(-1)

export const blame = (error: Diagnostic, candidates: Candidate[]): Candidate[] =>
	[atPlace, byName, lastBefore].map(find => find(error, candidates)).find(found => found.length > 0) ?? []
