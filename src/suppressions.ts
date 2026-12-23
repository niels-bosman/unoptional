import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UsageError } from './errors.ts'
import type { Finding } from './finding.ts'
import { isRecord, parseJson } from './json.ts'

export type Suppressions = Record<string, Record<string, number>>

export const SUPPRESSIONS = 'unoptional-suppressions.json'

const isCounts = (value: unknown): value is Record<string, number> =>
	isRecord(value) && Object.values(value).every(count => typeof count === 'number')

const isSuppressions = (value: unknown): value is Suppressions =>
	isRecord(value) && Object.values(value).every(isCounts)

const byName = <Value>([a]: [string, Value], [b]: [string, Value]) => (a < b ? -1 : 1)

export const readSuppressions = (root: string): Suppressions => {
	const file = join(root, SUPPRESSIONS)

	if (!existsSync(file)) {
		return {}
	}
	const content = parseJson(readFileSync(file, 'utf8'))

	if (!isSuppressions(content)) {
		throw new UsageError(`${SUPPRESSIONS} is damaged. Repair it, or run with --suppress to write it again.`)
	}

	return content
}

export const writeSuppressions = (root: string, findings: Finding[]) => {
	const files = [...Map.groupBy(findings, ({ file }) => file)].toSorted(byName)
	const content = files.map(([file, own]) => {
		const names = [...Map.groupBy(own, ({ name }) => name)].toSorted(byName)

		return [file, Object.fromEntries(names.map(([name, { length }]) => [name, length]))]
	})

	writeFileSync(join(root, SUPPRESSIONS), `${JSON.stringify(Object.fromEntries(content), null, 2)}\n`)
}

export const countSuppressions = (suppressions: Suppressions) =>
	Object.values(suppressions)
		.flatMap(names => Object.values(names))
		.reduce((sum, count) => sum + count, 0)

const placeOf = (file: string, name: string) => JSON.stringify([file, name])

export const suppress = (findings: Finding[], suppressions: Suppressions): Finding[] => {
	const left = new Map(
		Object.entries(suppressions).flatMap(([file, names]) =>
			Object.entries(names).map(([name, count]) => [placeOf(file, name), count] as const),
		),
	)

	return findings.map(finding => {
		const place = placeOf(finding.file, finding.name)
		const count = left.get(place) ?? 0

		left.set(place, count - 1)

		return count > 0 ? { ...finding, status: 'suppressed' } : finding
	})
}
