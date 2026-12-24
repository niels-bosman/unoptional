import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { totalmem } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { UsageError } from './errors.ts'
import { isRecord, parseJson } from './json.ts'

export type Finding = {
	kind: 'parameter' | 'prop' | 'field' | 'schema'
	name: string
	file: string
	line: number
	column: number
	callers: number
	advice: string
	status: 'fixable' | 'fixed' | 'manual' | 'suppressed'
}

export type Suppressions = Record<string, Record<string, number>>

export type Settings = {
	root: string
	configs: string[]
	paths: string[]
	schemas: boolean
	runExternalCode: boolean
	fix: boolean
	suppressions: Suppressions
}

const { arch, platform } = process
const SYSTEM = platform === 'win32' ? 'win32-x64' : `${platform}-${arch}`

export const PROGRAM = fileURLToPath(
	new URL(`../checker/bin/${SYSTEM}${platform === 'win32' ? '.exe' : ''}`, import.meta.url),
)

const MOST_MEMORY_WORTH_USING = 8e9
const MISSING = `unoptional has no checker for ${SYSTEM}. It runs on macOS, Linux and Windows. In a clone of its repository, run \`npm run build:checker\` first.`
const CRASHED =
	'The checker stopped unexpectedly. Please report this at https://github.com/niels-bosman/unoptional/issues'

const memoryToUse = () => {
	const total = Math.min(totalmem(), process.constrainedMemory() || Infinity)
	const free = Math.max(process.availableMemory(), total / 4)

	return Math.min(MOST_MEMORY_WORTH_USING, free / 2)
}

const isFindings = (value: unknown): value is Finding[] => Array.isArray(value)

const ask = async (settings: Settings) => {
	const { promise: answer, resolve: finish } = Promise.withResolvers<string>()
	const child = spawn(PROGRAM, { cwd: dirname(PROGRAM), stdio: 'pipe' })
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

export const check = async (settings: Settings): Promise<Finding[]> => {
	if (!existsSync(PROGRAM)) {
		throw new UsageError(MISSING)
	}
	const answer = await ask(settings).catch(() => null)

	if (isRecord(answer) && typeof answer.error === 'string') {
		throw new UsageError(answer.error)
	}

	if (!isRecord(answer) || !isFindings(answer.findings)) {
		throw new UsageError(CRASHED)
	}

	return answer.findings
}
