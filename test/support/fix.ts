import { expect } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './cli.ts'
import { withFolder, type Files } from './workspace.ts'

export const fixAndExpectNothingLeft = (files: Files, args: string[] = []) =>
	withFolder(files, async root => {
		const read = () =>
			Object.fromEntries(Object.keys(files).map(file => [file, readFileSync(join(root, file), 'utf8')]))
		const { code, errors, output } = await runCli(root, ['--fix', ...args])
		const fixed = read()

		await runCli(root, ['--fix', ...args])
		expect(read(), 'after a second run').toEqual(fixed)

		return { code, errors, fixed, output }
	})

export const main = (code: string) => ({ 'src/main.ts': `${code}\nexport {}` })

export const shownIn = (code: string, output: string) =>
	[...output.matchAll(/^ {2}src\/main\.tsx?:(\d+):(\d+)$/gm)].map(([, line, column]) =>
		String(code.split('\n')[Number(line) - 1]).slice(Number(column) - 1),
	)
