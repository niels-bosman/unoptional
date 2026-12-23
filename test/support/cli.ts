import { resolve } from 'node:path'
import type { Finding } from '../../src/index.ts'
import { isRecord } from '../../src/json.ts'

const CLI = resolve(import.meta.dirname, '../../src/cli.ts')

export const runCli = async (folder: string, args: string[] = []) => {
	const { exited, stderr, stdout } = Bun.spawn(['node', CLI, ...args], { cwd: folder, stdout: 'pipe', stderr: 'pipe' })
	const [code, errors, output] = await Promise.all([exited, new Response(stderr).text(), new Response(stdout).text()])

	return { code, errors, output }
}

const isFindings = (value: unknown): value is Finding[] =>
	Array.isArray(value) && value.every(item => isRecord(item) && typeof item.name === 'string')

export const findingsIn = async (folder: string, args: string[] = []): Promise<Finding[]> => {
	const { code, errors, output } = await runCli(folder, ['--json', ...args])

	if (code === 2 || errors !== '') {
		throw new Error(errors)
	}

	const findings: unknown = JSON.parse(output)

	if (!isFindings(findings)) {
		throw new Error(`Not a list of findings: ${output}`)
	}

	return findings
}

export const namesOf = (findings: Finding[]) =>
	findings.map(({ file, line, name }) => `${file}:${line} ${name}`).toSorted()
