import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { totalmem } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UsageError } from './errors.ts'
import { isRecord, parseJson } from './json.ts'
import { nodeProblem } from './node.ts'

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
	typesFrom: string[]
	advice: string
	status: 'fixable' | 'fixed' | 'manual' | 'warning' | 'suppressed'
}

export const isForTests = ({ neededAt }: Finding) => neededAt.length > 0

export type UncheckedPackage = { name: string; manifest: string; optionals: number; publishFields: string[] }

export type ConfigProblem = { config: string; problem: string }

type Fixes = { findings: Finding[]; checksRemoved: number; checksLeft: string[] }

export type Report = Fixes & { files: number; uncheckedPackages: UncheckedPackage[]; configProblems: ConfigProblem[] }

export type Suppressions = Record<string, Record<string, number>>

export type Settings = {
	root: string
	configs: string[]
	paths: string[]
	schemas: boolean
	tests: boolean
	fix: boolean
	cache: boolean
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
const KILLED =
	'The system stopped the checker, most likely because there was too little memory. Close other programs, or give the machine or container more memory. Or name one tsconfig.json, to check only that part.'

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

const ask = async (program: string, settings: Settings, checksLeft: string[]) => {
	const { promise: answer, resolve: finish } = Promise.withResolvers<string>()
	const child = spawn(program, { cwd: dirname(program), stdio: 'pipe' })
	let output = ''

	const giveUp = () => {
		finish('')
	}

	child.on('error', giveUp).on('close', (_, signal) => {
		finish(signal === 'SIGKILL' ? JSON.stringify({ error: KILLED }) : '')
	})
	child.stderr.pipe(process.stderr)
	child.stdin
		.on('error', () => {})
		.write(`${JSON.stringify({ ...settings, checksLeft, root: resolve(settings.root), memory: memoryToUse() })}\n`)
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

const check = async (settings: Settings, checksLeft: string[]): Promise<Report> => {
	if (nodeProblem !== '') {
		throw new UsageError(nodeProblem)
	}
	const answer = await ask(findProgram(), settings, checksLeft).catch(() => null)

	if (isRecord(answer) && typeof answer.error === 'string') {
		throw new UsageError(answer.error)
	}

	if (!isReport(answer)) {
		throw new UsageError(CRASHED)
	}

	return answer
}

const NOTHING_FIXED = { findings: [], checksRemoved: 0, checksLeft: [] }

export const checkAndFix = async (settings: Settings, before: Fixes = NOTHING_FIXED): Promise<Report> => {
	const { findings, ...checks } = await check(settings, before.checksLeft)
	const fixed = findings.filter(({ status }) => status === 'fixed')

	if (fixed.length === 0) {
		return { ...checks, ...before, findings: [...before.findings, ...findings] }
	}

	return checkAndFix(settings, {
		findings: [...before.findings, ...fixed],
		checksRemoved: before.checksRemoved + checks.checksRemoved,
		checksLeft: checks.checksLeft,
	})
}
