import { relative } from 'node:path'
import { digestOfFile, keyOf, readCache, writeCache, type Digests } from './cache-file.ts'
import type { Finding } from './finding.ts'
import type { Settings } from './settings.ts'

export type Run = () => Promise<Finding[]>

const LANES = 64

const digestsOf = async (root: string, watched: ReadonlySet<string>): Promise<Digests> => {
	const files = [...watched]
	const pairs: (readonly [string, string])[] = []

	for (let at = 0; at < files.length; at += LANES) {
		const lane = files.slice(at, at + LANES)

		pairs.push(
			...(await Promise.all(lane.map(async file => [relative(root, file), await digestOfFile(file)] as const))),
		)
	}

	return Object.fromEntries(pairs)
}

const areSame = (one: Digests, other: Digests) => {
	const names = Object.keys(one)

	return names.length === Object.keys(other).length && names.every(name => one[name] === other[name])
}

export const checkWithCache = async (
	settings: Settings,
	watched: ReadonlySet<string>,
	run: Run,
): Promise<Finding[]> => {
	const { root } = settings
	const key = keyOf(settings)
	const before = await digestsOf(root, watched)
	const reused = readCache(root, key).find(cached => areSame(cached.digests, before))

	if (reused) {
		return reused.findings
	}
	const findings = await run()

	writeCache(root, { key, digests: before, findings })

	return findings
}
