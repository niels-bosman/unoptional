import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findingsIn, namesOf, runCli } from './support/cli.ts'
import { markedIn, withFolder } from './support/workspace.ts'

const PROGRAMS = resolve(import.meta.dirname, 'programs')
const TSC = resolve(import.meta.dirname, '../node_modules/typescript/bin/tsc')

const run = (root: string, ...command: string[]) => {
	const { exitCode, stderr, stdout } = Bun.spawnSync(command, { cwd: root })

	return { code: exitCode, errors: stderr.toString(), output: stdout.toString() }
}

const unexplainedIn = (code: string) =>
	code.split('\n').filter(line => /[\w\]]\?:/.test(line) && !/← |kept: |^type |^interface /.test(line))

describe.each(readdirSync(PROGRAMS))('%s', file => {
	const files = {
		'package.json': '{ "private": true, "type": "module" }',
		'main.ts': readFileSync(join(PROGRAMS, file), 'utf8'),
	}

	const isStillWrong = files['main.ts'].startsWith('// still wrong: ')

	;(isStillWrong ? test.failing : test)('prints the same after --fix, and TypeScript accepts it', () =>
		withFolder(files, async root => {
			const [found, before] = [namesOf(await findingsIn(root)), run(root, 'node', 'main.ts')]

			await runCli(root, ['--fix'])
			expect(before).toMatchObject({ code: 0, errors: '' })
			expect(run(root, 'node', 'main.ts')).toEqual(before)
			expect(run(root, 'node', TSC)).toEqual({ code: 0, errors: '', output: '' })
			expect(found).toEqual(markedIn(files))
			expect(unexplainedIn(files['main.ts'])).toEqual([])
		}),
	)
})
