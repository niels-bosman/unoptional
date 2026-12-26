import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { totalmem } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UsageError } from './errors.ts'
import { isRecord, parseJson } from './json.ts'

export type Finding = {
	kind: 'parameter' | 'prop' | 'field' | 'schema'
	name: string
	owner: string
	file: string
	line: number
	column: number
	callers: number
	passedAt: string[]
	neverPassed: 'null' | 'undefined' | ''
	neededAt: string[]
	advice: string
	status: 'fixable' | 'fixed' | 'manual' | 'warning' | 'suppressed' | 'old'
}

export type Report = { files: number; findings: Finding[]; since: string; hasChanges: boolean }

export type Suppressions = Record<string, Record<string, number>>

export type Settings = {
	root: string
	configs: string[]
	paths: string[]
	schemas: boolean
	tests: boolean
	fix: boolean
	cache: boolean
	since: string | null
	suppressions: Suppressions
}

const { arch, platform } = process
const SYSTEM = platform === 'win32' ? 'win32-x64' : `${platform}-${arch}`

const NAME = `${SYSTEM}${platform === 'win32' ? '.exe' : ''}`

export const PROGRAM = fileURLToPath(new URL(`../checker/bin/${NAME}`, import.meta.url))

const MOST_MEMORY_WORTH_USING = 12e9
const MISSING = `unoptional has no checker for ${SYSTEM}. It runs on macOS, Linux and Windows. If you have one of those, install unoptional again, with optional dependencies. In a clone of its repository, run \`npm run build:checker\` first.`
const CRASHED =
	'The checker stopped unexpectedly. Please report this at https://github.com/niels-bosman/unoptional/issues'

const memoryToUse = () => {
	const total = Math.min(totalmem(), process.constrainedMemory() || Infinity)
	const free = Math.max(process.availableMemory(), total / 4)

	return Math.min(MOST_MEMORY_WORTH_USING, free / 2)
}

const findProgram = () => {
	if (existsSync(PROGRAM)) {
		return PROGRAM
	}

	try {
		return createRequire(import.meta.url).resolve(`unoptional-${SYSTEM}/${NAME}`)
	} catch {
		throw new UsageError(MISSING)
	}
}

const isReport = (value: unknown): value is Report => isRecord(value) && Array.isArray(value.findings)

const ask = async (program: string, settings: Settings & { old: Finding[] }) => {
	const { promise: answer, resolve: finish } = Promise.withResolvers<string>()
	const child = spawn(program, { cwd: dirname(program), stdio: 'pipe' })
	let output = ''

	const giveUp = () => {
		finish('')
	}

	child.on('error', giveUp).on('close', giveUp)
	child.stderr.pipe(process.stderr)
	child.stdin
		.on('error', giveUp)
		.write(`${JSON.stringify({ ...settings, root: resolve(settings.root), memory: memoryToUse() })}\n`)
	child.stdout.setEncoding('utf8').on('data', (part: string) => {
		output += part

		if (part.endsWith('\n')) {
			finish(output)
		}
	})
	await answer
	child.stdin.destroy()
	child.stdout.destroy()
	child.stderr.destroy()
	child.unref()

	return parseJson(await answer)
}

const check = async (settings: Settings & { old: Finding[] }): Promise<Report> => {
	const answer = await ask(findProgram(), settings).catch(() => null)

	if (isRecord(answer) && typeof answer.error === 'string') {
		throw new UsageError(answer.error)
	}

	if (!isReport(answer)) {
		throw new UsageError(CRASHED)
	}

	return answer
}

const repeat = async (settings: Settings, old: Finding[], fixedBefore: Finding[]): Promise<Report> => {
	const report = await check({ ...settings, old })
	const fixed = report.findings.filter(({ status }) => status === 'fixed')

	return fixed.length === 0
		? { ...report, findings: [...fixedBefore, ...report.findings] }
		: repeat(settings, old, [...fixedBefore, ...fixed])
}

export const checkAndFix = async (settings: Settings): Promise<Report> => {
	if (settings.since === null) {
		return repeat(settings, [], [])
	}
	const before = await check({ ...settings, fix: false, old: [], paths: [], suppressions: {} })

	return before.hasChanges
		? { ...(await repeat({ ...settings, since: null }, before.findings, [])), since: before.since }
		: before
}
