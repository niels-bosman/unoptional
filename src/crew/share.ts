import type { Listing } from '../compiler/index.ts'

export type Share = { config: string; files: string[] }

const FILES_PER_SHARE = 800

const chunksOf = (files: string[]) =>
	Array.from({ length: Math.max(1, Math.ceil(files.length / FILES_PER_SHARE)) }, (_, at) =>
		files.slice(at * FILES_PER_SHARE, (at + 1) * FILES_PER_SHARE),
	)

export const divide = (listings: Listing[], claimed: Iterable<string>): Share[] => {
	const taken = new Set(claimed)

	return listings.flatMap(({ config, files }) => {
		const own = files.filter(file => !taken.has(file))

		for (const file of own) {
			taken.add(file)
		}

		return chunksOf(own).map(chunk => ({ config, files: chunk }))
	})
}
