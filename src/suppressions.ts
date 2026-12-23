import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UsageError } from './errors.ts'
import type { Finding } from './index.ts'

/** File → name → how many. Without line numbers, so edits elsewhere in a file do not matter. */
export type Suppressions = Record<string, Record<string, number>>

export const SUPPRESSIONS = 'unoptional-suppressions.json'

const isSuppressions = (value: unknown): value is Suppressions =>
	typeof value === 'object' &&
	value !== null &&
	Object.values(value).every(
		names =>
			typeof names === 'object' && names !== null && Object.values(names).every(count => typeof count === 'number'),
	)

export const readSuppressions = (root: string): Suppressions => {
	const file = join(root, SUPPRESSIONS)

	if (!existsSync(file)) {
		return {}
	}

	try {
		const content: unknown = JSON.parse(readFileSync(file, 'utf8'))

		if (isSuppressions(content)) {
			return content
		}
	} catch {
		// Falls through to the same message.
	}

	throw new UsageError(`${SUPPRESSIONS} is damaged. Repair it, or run with --suppress to write it again.`)
}

export const writeSuppressions = (root: string, findings: Finding[]) => {
	const files = [...Map.groupBy(findings, ({ file }) => file)].sort(([a], [b]) => (a < b ? -1 : 1))
	const content = files.map(([file, own]) => {
		const names = [...Map.groupBy(own, ({ name }) => name)].sort(([a], [b]) => (a < b ? -1 : 1))

		return [file, Object.fromEntries(names.map(([name, { length }]) => [name, length]))]
	})

	writeFileSync(join(root, SUPPRESSIONS), `${JSON.stringify(Object.fromEntries(content), null, 2)}\n`)
}

export const countSuppressions = (suppressions: Suppressions) =>
	Object.values(suppressions)
		.flatMap(names => Object.values(names))
		.reduce((sum, count) => sum + count, 0)

/** Marks the findings that are suppressed. If a file has more of a name than it may, the last ones stay. */
export const suppress = (findings: Finding[], suppressions: Suppressions): Finding[] => {
	const left = new Map(
		Object.entries(suppressions).map(([file, names]) => [file, new Map(Object.entries(names))] as const),
	)

	return findings.map(finding => {
		const names = left.get(finding.file)
		const count = names?.get(finding.name) ?? 0

		if (count <= 0) {
			return finding
		}
		names!.set(finding.name, count - 1)

		return { ...finding, status: 'suppressed' }
	})
}
