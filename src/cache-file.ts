import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import type { Finding } from './finding.ts'
import { isRecord, parseJson } from './json.ts'
import type { Settings } from './settings.ts'

const VERSION = 1
const FOLDER = join('node_modules', '.cache', 'unoptional')
const KINDS = ['parameter', 'prop', 'field', 'schema'] as const
const STATUSES = ['fixable', 'fixed', 'manual', 'suppressed'] as const

export type Digests = Record<string, string>
export type Cached = { key: string; digests: Digests; findings: Finding[] }

export const digestOf = (text: string) => createHash('sha1').update(text).digest('hex')

const stampsIn = (folder: string): string[] => {
	try {
		return readdirSync(folder, { recursive: true, withFileTypes: true })
			.filter(entry => entry.isFile())
			.map(entry => {
				const file = join(entry.parentPath, entry.name)
				const { mtimeMs, size } = statSync(file)

				return `${relative(folder, file)}:${size}:${mtimeMs}`
			})
	} catch {
		return []
	}
}

const TOOL = digestOf(
	[...stampsIn(import.meta.dirname), ...stampsIn(join(import.meta.dirname, '../native/bin'))].toSorted().join('\n'),
)

export const digestOfFile = async (file: string) => {
	try {
		return createHash('sha1')
			.update(await readFile(file))
			.digest('hex')
	} catch {
		return ''
	}
}

export const keyOf = ({ compiler, configs, runExternalCode, schemas, suppressions }: Settings) =>
	digestOf(JSON.stringify([VERSION, TOOL, compiler, configs.toSorted(), runExternalCode, schemas, suppressions]))

const isFinding = (value: unknown): value is Finding => {
	if (!isRecord(value)) {
		return false
	}
	const { advice, callers, column, file, kind, line, name, status } = value

	return (
		KINDS.some(known => known === kind) &&
		STATUSES.some(known => known === status) &&
		typeof callers === 'number' &&
		typeof column === 'number' &&
		typeof line === 'number' &&
		typeof advice === 'string' &&
		typeof file === 'string' &&
		typeof name === 'string'
	)
}

const digestsFrom = (value: unknown): Digests =>
	isRecord(value)
		? Object.fromEntries(
				Object.entries(value).flatMap(([file, digest]) =>
					typeof digest === 'string' && digest !== '' ? [[file, digest] as const] : [],
				),
			)
		: {}

const findingsIn = (value: unknown): Finding[][] => (Array.isArray(value) && value.every(isFinding) ? [value] : [])

const cachedFrom = (value: unknown): Cached[] => {
	if (!isRecord(value) || typeof value.key !== 'string') {
		return []
	}
	const { key } = value
	const digests = digestsFrom(value.digests)

	return findingsIn(value.findings).map(findings => ({ key, digests, findings }))
}

const placeFor = (root: string) => join(root, FOLDER, 'findings.json')

export const readCache = (root: string, key: string): Cached[] => {
	const file = placeFor(root)

	if (!existsSync(file)) {
		return []
	}

	return cachedFrom(parseJson(readFileSync(file, 'utf8'))).filter(cached => cached.key === key)
}

const canCache = (root: string) => {
	try {
		return lstatSync(join(root, 'node_modules')).isDirectory()
	} catch {
		return false
	}
}

export const writeCache = (root: string, cached: Cached) => {
	if (!canCache(root)) {
		return
	}
	const file = placeFor(root)

	try {
		mkdirSync(dirname(file), { recursive: true })
		writeFileSync(file, JSON.stringify(cached))
	} catch {
		return
	}
}
