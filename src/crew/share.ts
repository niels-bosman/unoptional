import type { Program } from '../compiler/index.ts'

export type Share = { config: string; files: string[] }

export const COST_OF_OPENING = 250

const weightOf = ({ files }: Share) => files.length + COST_OF_OPENING

export const sliceInto = (files: string[], count: number) =>
	Array.from({ length: count }, (_, at) =>
		files.slice(Math.floor((at * files.length) / count), Math.floor(((at + 1) * files.length) / count)),
	)

export const claim = (listings: Share[], claimed: Iterable<string>): Share[] => {
	const taken = new Set(claimed)

	return listings.map(({ config, files }) => {
		const own = files.filter(file => !taken.has(file))

		for (const file of own) {
			taken.add(file)
		}

		return { config, files: own }
	})
}

const totalOf = (shares: Share[]) => shares.reduce((sum, share) => sum + weightOf(share), 0)

export const planFor = (programs: Program[], hands: number): Share[][] => {
	const claims = claim(programs, [])
	const filesPerSlice = Math.max(COST_OF_OPENING, totalOf(claims) / hands - COST_OF_OPENING)

	const slice = ({ config, files }: Share) => {
		const count = Math.max(1, Math.round(files.length / filesPerSlice))

		return sliceInto(files, Math.min(hands, count)).map(part => ({ config, files: part }))
	}
	const shares = claims.flatMap(slice)
	const posts = Array.from({ length: hands }, (): Share[] => [])

	for (const share of shares.toSorted((a, b) => weightOf(b) - weightOf(a))) {
		const load = Math.min(...posts.map(totalOf))

		posts.find(post => totalOf(post) === load)?.push(share)
	}

	return posts.filter(post => post.length > 0)
}
