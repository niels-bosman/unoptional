import { describe, expect, test } from 'bun:test'
import manifest from '../package.json' with { type: 'json' }
import { runCli } from './support/cli.ts'
import { config, withFolder, type Files } from './support/workspace.ts'

const unnecessary: Files = {
	'src/main.ts': `const pad = (text: string, size = 2) => text.padEnd(size)\npad('a', 1)\npad('b', 2)\nexport {}`,
}
const clean: Files = { 'src/main.ts': `export const pad = (text: string, size: number) => text.padEnd(size)` }
const run = (files: Files, args: string[] = []) => withFolder(files, root => runCli(root, args))

describe('the command', () => {
	test('explains each finding and exits with 1', async () => {
		const { code, output } = await run(unnecessary)

		expect(output).toBe(
			`src/main.ts
  1:28  error  \`size\` of \`pad\`: replace the default by \`: number\`, both callers pass it  src/main.ts:2, 3  parameter

✖ 1 unnecessary optional in 1 file (1 fixable)
  Run with --fix to make it required, and remove the checks that this makes useless.
  If one must stay optional, put \`// unoptional-ignore\` on the line above it.
Checked 1 file in 0.1s.
`,
		)
		expect(code).toBe(1)
	})

	test('exits with 0 when there is nothing to report', async () => {
		expect(await run(clean)).toEqual({
			code: 0,
			errors: '',
			output: '✔ No unnecessary optionals found.\nChecked 1 file in 0.1s.\n',
		})
	})

	test('prints findings as JSON', async () => {
		const { output } = await run(unnecessary, ['--json'])

		expect(JSON.parse(output)).toEqual({
			summary: { files: 1, fixable: 1, manual: 0, warnings: 0, fixed: 0, checksRemoved: 0, suppressed: 0 },
			findings: [
				{
					kind: 'parameter',
					name: 'size',
					owner: 'pad',
					file: 'src/main.ts',
					line: 1,
					column: 28,
					callers: 2,
					passedAt: ['src/main.ts:2:1', 'src/main.ts:3:1'],
					neverPassed: '',
					neededAt: [],
					typesFrom: [],
					advice: 'replace the default by `: number`',
					status: 'fixable',
				},
			],
			checksLeft: [],
			uncheckedPackages: [],
			configProblems: [],
		})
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

	test.each(['--version', '-v'])('prints its version for %s', async flag => {
		expect(await run(clean, [flag])).toEqual({ code: 0, errors: '', output: `${manifest.version}\n` })
	})

	test.each<[string, Files, string[], string]>([
		['an unknown option', clean, ['--nope'], `Error: Unknown option '--nope'. Use --fix, `],
		['an option that it no longer has', clean, ['--no-fix'], `Error: Unknown option '--no-fix'. Use --fix, `],
		['a value for an option', clean, ['--fix=all'], `Error: Option '--fix' does not take an argument. Use `],
		['a folder without a tsconfig', { 'tsconfig.json': config({}, { files: [] }) }, [], 'Error: No tsconfig.json'],
		['a tsconfig that does not exist', clean, ['nope.json'], 'nope.json'],
		[
			'a content mapper that is not installed',
			{
				'tsconfig.json': config({}, { contentMappers: [{ package: 'no-such-mapper', extensions: ['.vue'] }] }),
				'src/App.vue': '<template><i /></template>',
				'src/main.ts': 'export {}',
			},
			[],
			"'no-such-mapper' could not be resolved",
		],
	])('exits with 2 and a clear message for %s', async (_, files, args, message) => {
		const { code, errors } = await run(files, args)

		expect(errors).toContain(message)
		expect(errors).not.toContain('    at ')
		expect(code).toBe(2)
	})
})

test('still takes the flag that Vue once needed', async () => {
	expect(await run(clean, ['--runExternalCode'])).toEqual(await run(clean))
})

test('reads a folder that is named like a source file', async () => {
	expect((await run({ ...unnecessary, 'src/chart.js/data.json': '{}' })).code).toBe(1)
})
