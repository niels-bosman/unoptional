import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { UsageError } from './errors.ts'
import type { Finding } from './finding.ts'
import { isRecord, parseJson } from './json.ts'
import { memoryToUse } from './memory.ts'
import { PROGRAM, SYSTEM } from './program.ts'
import type { Settings } from './settings.ts'

const MISSING = `unoptional has no checker for ${SYSTEM}. It runs on macOS, Linux and Windows. In a clone of its repository, run \`npm run build:native\` first.`
const CRASHED =
	'The checker stopped unexpectedly. Please report this at https://github.com/niels-bosman/unoptional/issues'

const isFindings = (value: unknown): value is Finding[] => Array.isArray(value)

const ask = async (settings: Settings) => {
	const { promise: answer, resolve } = Promise.withResolvers<string>()
	const child = spawn(PROGRAM, { stdio: 'pipe' })
	let output = ''

	const giveUp = () => {
		resolve('')
	}

	child.on('error', giveUp).on('close', giveUp)
	child.stderr.pipe(process.stderr)
	child.stdin.on('error', giveUp).write(`${JSON.stringify({ ...settings, memory: memoryToUse() })}\n`)
	child.stdout.setEncoding('utf8').on('data', (part: string) => {
		output += part

		if (part.endsWith('\n')) {
			resolve(output)
		}
	})
	await answer
	child.stdin.destroy()
	child.stdout.destroy()
	child.stderr.destroy()
	child.unref()

	return parseJson(await answer)
}

export const checkOnce = async (settings: Settings): Promise<Finding[]> => {
	if (!existsSync(PROGRAM)) {
		throw new UsageError(MISSING)
	}
	const answer = await ask(settings)

	if (isRecord(answer) && typeof answer.error === 'string') {
		throw new UsageError(answer.error)
	}

	if (!isRecord(answer) || !isFindings(answer.findings)) {
		throw new UsageError(CRASHED)
	}

	return answer.findings
}
