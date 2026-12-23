import type { Diagnostic } from 'typescript/sync'

type Spot = { file: string; position: number }

export type Problem = Spot & { isTooDeep: boolean; places: Spot[]; names: string[] }

const TYPE_IS_TOO_DEEP = 2589

const messagesOf = ({ messageChain = [], text }: Diagnostic): string[] => [text, ...messageChain.flatMap(messagesOf)]

const namesIn = (message: string) => {
	const quoted = [...message.matchAll(/'([\w$.]+)'/g)].flatMap(([, name = '']) => name.split('.'))
	const [, listed = ''] = /': ([\w$, ]+)/.exec(message) ?? []

	return [...quoted, ...listed.split(', ')]
}

const fileOf = ({ fileName }: Diagnostic): string => fileName ?? ''

const spotOf = (error: Diagnostic): Spot => ({ file: fileOf(error), position: error.pos })

const identityOf = ({ code, fileName, pos }: Diagnostic) => `${fileName}:${pos}:${code}`

const problemOf = (error: Diagnostic): Problem => ({
	...spotOf(error),
	isTooDeep: error.code === TYPE_IS_TOO_DEEP,
	places: [error, ...(error.relatedInformation ?? [])].map(spotOf),
	names: messagesOf(error).flatMap(namesIn),
})

export const createBaseline = () => {
	const knownIn = new Map<string, ReadonlySet<string>>()

	return (errors: readonly Diagnostic[], errorsBefore: (file: string) => readonly Diagnostic[]): Problem[] => {
		const isNew = (error: Diagnostic) => {
			const file = fileOf(error)
			const known = knownIn.get(file) ?? new Set(errorsBefore(file).map(identityOf))

			knownIn.set(file, known)

			return !known.has(identityOf(error))
		}

		return errors.filter(isNew).map(problemOf)
	}
}

export type Baseline = ReturnType<typeof createBaseline>
