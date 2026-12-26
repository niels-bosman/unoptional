import { resolve } from 'node:path'
import type { Finding } from '../../src/index.ts'
import { isRecord } from '../../src/json.ts'

const CLI = resolve(import.meta.dirname, '../../src/cli.ts')

export const runCli = async (folder: string, args: string[] = [], env: Record<string, string> = {}) => {
	const { exited, stderr, stdout } = Bun.spawn(['node', CLI, ...args], {
		cwd: folder,
		env: { ...process.env, ...env },
		stdout: 'pipe',
		stderr: 'pipe',
	})
	const [code, errors, printed] = await Promise.all([exited, new Response(stderr).text(), new Response(stdout).text()])

	return { code, errors, output: printed.replace(/ in [\d.]+s\.\n$/, ' in 0.1s.\n') }
}

const isFindings = (value: unknown): value is Finding[] =>
	Array.isArray(value) && value.every(item => isRecord(item) && typeof item.name === 'string')

export const findingsIn = async (folder: string, args: string[] = []): Promise<Finding[]> => {
	const { code, errors, output } = await runCli(folder, ['--json', ...args])

	if (code === 2 || errors !== '') {
		throw new Error(errors)
	}

	const answer: unknown = JSON.parse(output)

	if (!isRecord(answer) || !isFindings(answer.findings)) {
		throw new Error(`No list of findings: ${output}`)
	}

	return answer.findings
}

export const namesOf = (findings: Finding[]) =>
	findings.map(({ file, line, name }) => `${file}:${line} ${name}`).toSorted()
