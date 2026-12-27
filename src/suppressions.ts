import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { Finding, Suppressions } from './checker.ts'
import { UsageError } from './errors.ts'
import { isRecord, parseJson } from './json.ts'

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
		throw new UsageError(
			`${SUPPRESSIONS} is damaged. Repair it, or run with --suppress on the whole project to write it again.`,
		)
	}

	return content
}

const realPath = (path: string) => (existsSync(path) ? realpathSync.native(path) : path)

const isWithin = (folder: string, file: string) => {
	const way = relative(folder, file)

	return !isAbsolute(way) && way.split(sep)[0] !== '..'
}

export const suppressionsOutside = (root: string, paths: string[], suppressions: Suppressions): Suppressions => {
	const base = realPath(root)
	const folders = paths.map(path => realPath(resolve(root, path)))

	return Object.fromEntries(
		Object.entries(suppressions).filter(
			([file]) => folders.length > 0 && !folders.some(folder => isWithin(folder, join(base, file))),
		),
	)
}

export const suppressionsFor = (findings: Finding[]): Suppressions =>
	Object.fromEntries(
		[...Map.groupBy(findings, ({ file }) => file)].map(([file, own]) => {
			const names = [...Map.groupBy(own, ({ name }) => name)].toSorted(byName)

			return [file, Object.fromEntries(names.map(([name, { length }]) => [name, length]))]
		}),
	)

const highestCounts = (before: Record<string, number>, found: Record<string, number>) => {
	const ascending = [before, found].flatMap(Object.entries<number>).toSorted(([, a], [, b]) => a - b)

	return Object.fromEntries(Object.entries(Object.fromEntries(ascending)).toSorted(byName))
}

export const highestSuppressions = (before: Suppressions, found: Suppressions): Suppressions =>
	Object.fromEntries(
		Object.keys({ ...before, ...found }).map(file => [file, highestCounts(before[file] ?? {}, found[file] ?? {})]),
	)

export const writeSuppressions = (root: string, suppressions: Suppressions) => {
	const content = Object.fromEntries(Object.entries(suppressions).toSorted(byName))

	writeFileSync(join(root, SUPPRESSIONS), `${JSON.stringify(content, null, 2)}\n`)
}

export const countSuppressions = (suppressions: Suppressions) =>
	Object.values(suppressions)
		.flatMap(names => Object.values(names))
		.reduce((sum, count) => sum + count, 0)
