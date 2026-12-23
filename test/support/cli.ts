import { resolve } from 'node:path'
import type { Finding } from '../../src/index.ts'

const CLI = resolve(import.meta.dirname, '../../src/cli.ts')

/** Runs the command as a user does. It needs Node, because the TypeScript API does not run in Bun. */
export const runCli = async (folder: string, args: string[] = []) => {
	const { exited, stderr, stdout } = Bun.spawn(['node', CLI, ...args], { cwd: folder, stdout: 'pipe', stderr: 'pipe' })
	const [code, errors, output] = await Promise.all([exited, new Response(stderr).text(), new Response(stdout).text()])

	return { code, errors, output }
}

export const findingsIn = async (folder: string, args: string[] = []): Promise<Finding[]> => {
	const { code, errors, output } = await runCli(folder, ['--json', ...args])

	if (code === 2 || errors !== '') {
		throw new Error(errors)
	}

	return JSON.parse(output)
}

export const namesOf = (findings: Finding[]) => findings.map(({ file, line, name }) => `${file}:${line} ${name}`).sort()
