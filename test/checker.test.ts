import { expect, test } from 'bun:test'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import manifest from '../package.json' with { type: 'json' }
import { PROGRAM } from '../src/checker.ts'
import { withFolder } from './support/workspace.ts'

const OLD = '20.11.1'
const ON_OLD_NODE = `data:text/javascript,delete Promise.withResolvers;Object.defineProperty(process.versions,'node',{value:'${OLD}'})`

const run = async (root: string, args: string[]) => {
	const { exited, stderr } = Bun.spawn(['node', ...args], { cwd: root, stdout: 'ignore', stderr: 'pipe' })

	return { code: await exited, errors: await new Response(stderr).text() }
}

const withCopy = (use: (root: string) => ReturnType<typeof run>) =>
	withFolder({ 'package.json': '{ "type": "module" }' }, root => {
		cpSync(resolve(import.meta.dirname, '../src'), join(root, 'src'), { recursive: true })

		return use(root)
	})

const runWith = (program: string) =>
	withCopy(root => {
		if (program !== '') {
			mkdirSync(join(root, 'checker/bin'), { recursive: true })
			writeFileSync(join(root, 'checker/bin', basename(PROGRAM)), program, { mode: 0o755 })
		}

		return run(root, ['src/cli.ts'])
	})

test.each<[string, string, string]>([
	['has no checker for this system', '', 'npm run build:checker'],
	['has a checker that stops', '#!/bin/sh\nexit 3\n', 'stopped unexpectedly'],
	['has a checker that crashes', '#!/bin/sh\nkill -ABRT $$\n', 'stopped unexpectedly'],
])('exits with 2 and says so when it %s', async (_, program, message) => {
	const { code, errors } = await runWith(program)

	expect(errors).toContain(message)
	expect(errors).not.toContain('    at ')
	expect(code).toBe(2)
})

test.skipIf(process.platform === 'win32').each([
	['before it reads anything', ''],
	['while it works', 'read -r settings\n'],
])('says that memory is the likely cause when the system kills the checker %s', async (_, first) => {
	const { code, errors } = await runWith(`#!/bin/sh\n${first}kill -KILL $$\n`)

	expect(errors).toContain('too little memory')
	expect(errors).not.toContain('report this')
	expect(code).toBe(2)
})

const TOO_OLD = `unoptional needs Node ${manifest.engines.node.replace('>=', '')} or newer, but this is Node ${OLD}.`

test('says which Node it needs, before it loads what an old one cannot', async () => {
	const { code, errors } = await withCopy(root => {
		rmSync(join(root, 'src/command'), { recursive: true })

		return run(root, ['--import', ON_OLD_NODE, 'src/cli.ts'])
	})

	expect(errors).toStartWith(`Error: ${TOO_OLD}`)
	expect(errors).not.toContain('    at ')
	expect(code).toBe(2)
})

test('says which Node it needs to code that calls the package', async () => {
	const call = `import { findUnnecessaryOptionals } from './src/index.ts'\nawait findUnnecessaryOptionals({ root: '.' })`
	const { errors } = await withCopy(root => run(root, ['--import', ON_OLD_NODE, '--input-type=module', '--eval', call]))

	expect(errors).toContain(TOO_OLD)
	expect(errors).not.toContain('report this')
})
