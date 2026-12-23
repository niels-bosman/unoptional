export type Share = { config: string; files: string[] }

export const MAX_FILES_PER_SHARE = 800

const chunksOf = (files: string[], size: number) =>
	Array.from({ length: Math.max(1, Math.ceil(files.length / size)) }, (_, at) =>
		files.slice(at * size, (at + 1) * size),
	)

export const divide = (listings: Share[], claimed: Iterable<string>, size: number): Share[] => {
	const taken = new Set(claimed)

	return listings.flatMap(({ config, files }) => {
		const own = files.filter(file => !taken.has(file))

		for (const file of own) {
			taken.add(file)
		}

		return chunksOf(own, size).map(chunk => ({ config, files: chunk }))
	})
}
