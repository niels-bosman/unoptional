import { expect, test } from 'bun:test'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { PROGRAM } from '../src/program.ts'
import { withFolder } from './support/workspace.ts'

const runWith = (program: string) =>
	withFolder({}, async root => {
		cpSync(resolve(import.meta.dirname, '../src'), join(root, 'src'), { recursive: true })

		if (program !== '') {
			mkdirSync(join(root, 'native/bin'), { recursive: true })
			writeFileSync(join(root, 'native/bin', basename(PROGRAM)), program, { mode: 0o755 })
		}
		const { exited, stderr } = Bun.spawn(['node', 'src/cli.ts'], { cwd: root, stdout: 'ignore', stderr: 'pipe' })

		return { code: await exited, errors: await new Response(stderr).text() }
	})

test.each<[string, string, string]>([
	['has no checker for this system', '', 'npm run build:native'],
	['has a checker that stops', '#!/bin/sh\nexit 3\n', 'stopped unexpectedly'],
])('exits with 2 and says so when it %s', async (_, program, message) => {
	const { code, errors } = await runWith(program)

	expect(errors).toContain(message)
	expect(errors).not.toContain('    at ')
	expect(code).toBe(2)
})
