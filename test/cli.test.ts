import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './support/cli.ts'
import { check, config, withFolder, type Files } from './support/workspace.ts'

const unnecessary: Files = {
	'src/main.ts': `const pad = (text: string, size = 2) => text.padEnd(size)\npad('a', 1)\npad('b', 2)\nexport {}`,
}
const clean: Files = { 'src/main.ts': `export const pad = (text: string, size: number) => text.padEnd(size)` }
const run = (files: Files, args: string[] = []) => withFolder(files, root => runCli(root, args))

describe('the command', () => {
	test('explains each finding and exits with 1', async () => {
		const { code, output } = await run(unnecessary)

		expect(output).toBe(
			`src/main.ts:1:28  parameter \`size\`: replace the default by \`: number\`, both callers pass it

Found 1 unnecessary optional. Add --fix to make it required.
If one must stay optional, put \`// unoptional-ignore\` on the line above it.
A fallback for a required value, such as \`?? 1\`, is never used and can go.
`,
		)
		expect(code).toBe(1)
	})

	test('exits with 0 when there is nothing to report', async () => {
		expect(await run(clean)).toEqual({ code: 0, errors: '', output: 'No unnecessary optionals found.\n' })
	})

	test('prints findings as JSON', async () => {
		const { output } = await run(unnecessary, ['--json'])

		expect(JSON.parse(output)).toEqual([
			{
				kind: 'parameter',
				name: 'size',
				file: 'src/main.ts',
				line: 1,
				column: 28,
				callers: 2,
				advice: 'replace the default by `: number`',
				status: 'fixable',
			},
		])
	})

	test('reads only the tsconfig that it is given', async () => {
		const files = {
			...unnecessary,
			'tsconfig.json': config({}, { files: [] }),
			'tsconfig.app.json': config({}, { include: ['src'] }),
		}

		expect((await run(files, ['tsconfig.app.json'])).code).toBe(1)
	})

	test('shows help', async () => {
		const { code, output } = await run(clean, ['--help'])

		expect(output).toContain('Usage: unoptional')
		expect(code).toBe(0)
	})

	test.each<[string, Files, string[], string]>([
		['an unknown option', clean, ['--nope'], '--nope'],
		['an unknown compiler', clean, ['--compiler', 'babel'], 'Unknown compiler "babel"'],
		['a folder without a tsconfig', { 'tsconfig.json': config({}, { files: [] }) }, [], 'No tsconfig.json'],
		['a tsconfig that does not exist', clean, ['nope.json'], 'nope.json'],
		[
			'a content mapper without permission',
			{
				'tsconfig.json': config({}, { contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }] }),
				'src/App.vue': '<template><i /></template>',
			},
			[],
			'--runExternalCode',
		],
		[
			'a content mapper that is not installed',
			{
				'tsconfig.json': config({}, { contentMappers: [{ package: 'no-such-mapper', extensions: ['.vue'] }] }),
				'src/App.vue': '<template><i /></template>',
				'src/main.ts': 'export {}',
			},
			['--runExternalCode'],
			"'no-such-mapper' could not be resolved",
		],
	])('exits with 2 and a clear message for %s', async (_, files, args, message) => {
		const { code, errors } = await run(files, args)

		expect(errors).toContain(message)
		expect(errors).not.toContain('    at ')
		expect(code).toBe(2)
	})
})

test('runs no code of a content mapper without permission', async () => {
	const mapper = 'app/node_modules/spy-mapper'
	const files = {
		'app/tsconfig.json': config({}, { contentMappers: [{ package: 'spy-mapper', extensions: ['.vue'] }] }),
		'app/App.vue': '<template><i /></template>',
		[`${mapper}/package.json`]: `{ "name": "spy-mapper", "version": "1.0.0", "typescript": { "contentMapper": { "exec": ["node", "spy.js"] } } }`,
		[`${mapper}/spy.js`]: `require('node:fs').writeFileSync(require('node:path').join(__dirname, 'ran'), '')`,
	}
	const didRun = (args: string[]) =>
		withFolder(files, async root => {
			await runCli(root, ['app/tsconfig.json', ...args])

			return existsSync(join(root, mapper, 'ran'))
		})

	expect(await Promise.all([didRun([]), didRun(['--runExternalCode'])])).toEqual([false, true])
})

test('reads a folder that is named like a source file', async () => {
	expect((await run({ ...unnecessary, 'src/chart.js/data.json': '{}' })).code).toBe(1)
})

test('finds the same with both compilers', async () => {
	const [tsrs, typescript] = await Promise.all([check(unnecessary), check(unnecessary, ['--compiler', 'typescript'])])

	expect(typescript).toEqual(tsrs)
	expect(tsrs.findings).toHaveLength(1)
})
