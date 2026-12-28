import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './support/cli.ts'
import { fixAndExpectNothingLeft } from './support/fix.ts'
import { config, withFolder, type Files } from './support/workspace.ts'

const optional = `export const pad = (text: string, size?: number) => text.padEnd(size ?? 2)\n`
const passes = `import { pad } from './text'\npad('a', 1)\n`
const library: Files = {
	'tsconfig.json': config({}, { files: [] }),
	'lib/tsconfig.json': config(),
	'lib/text.ts': optional,
	'lib/one.ts': passes,
	'lib/index.ts': `export { pad as fill } from './text'\n`,
}
const MISSING = '{ "extends": "./paths.json" }'
const inApp = (tsconfig: string): Files => ({
	'app/tsconfig.json': tsconfig,
	'app/main.ts': `import { fill } from '~lib'\nfill('b')\n`,
})
const refused = (...problems: string[]) =>
	[
		'Error: --fix changed nothing, because TypeScript could not fully read a config. That can hide a caller, which a fix would then break.',
		...problems.map(problem => `  ${problem}`),
		'  Repair it, or install what it extends. If it is broken on purpose, name each tsconfig.json to check instead.',
		'',
	].join('\n')
const NOT_THERE = `app/tsconfig.json: Cannot read file 'app/paths.json'.`

describe('--fix changes nothing when a config cannot be read', () => {
	test.each<[string, Files, string[], string[]]>([
		['because what it extends is not there', inApp(MISSING), [], [NOT_THERE]],
		[
			'because it is not valid JSON',
			inApp('{ "compilerOptions": { "strict": true,, } }'),
			[],
			['app/tsconfig.json: Property assignment expected.'],
		],
		[
			'because what it extends is not valid JSON',
			{ ...inApp('{ "extends": "../base.json" }'), 'base.json': '{,}' },
			[],
			['base.json: Property assignment expected.'],
		],
		[
			'when there are more',
			{ ...inApp(MISSING), 'lib/tsconfig.json': MISSING },
			[],
			[NOT_THERE, `lib/tsconfig.json: Cannot read file 'lib/paths.json'.`],
		],
		['also outside the folder to fix', inApp(MISSING), ['lib'], [NOT_THERE]],
		['also with --suppress', inApp(MISSING), ['--suppress'], [NOT_THERE]],
		['also with --json', inApp(MISSING), ['--json'], [NOT_THERE]],
	])('%s', async (_, twist, args, problems) => {
		const files = { ...library, ...twist }

		await withFolder(files, async root => {
			const before = await runCli(root)

			expect(before.code).toBe(1)
			expect(await runCli(root, ['--fix', ...args])).toEqual({ code: 2, errors: refused(...problems), output: '' })

			for (const [file, content] of Object.entries(files)) {
				expect(readFileSync(join(root, file), 'utf8')).toBe(content)
			}
			expect(existsSync(join(root, 'unoptional-suppressions.json'))).toBe(false)
			expect(await runCli(root)).toEqual(before)
		})
	})
})

describe('--fix goes on', () => {
	const fixed = optional.replace('size?: number', 'size: number').replace('size ?? 2', 'size')
	const own: Files = { 'lib/index.ts': 'export {}\n' }

	test.each<[string, Files, string[]]>([
		['when every config can be read', {}, []],
		[
			'next to a test fixture that is broken on purpose',
			{ 'test/fixtures/broken/tsconfig.json': '{,}', 'test/fixtures/broken/main.ts': 'export {}\n' },
			[],
		],
		[
			'next to a broken config when others are named',
			{ 'site/tsconfig.json': MISSING, 'site/main.ts': 'export {}\n' },
			['lib/tsconfig.json'],
		],
	])('%s', async (_, twist, args) => {
		const { code, errors, fixed: files } = await fixAndExpectNothingLeft({ ...library, ...own, ...twist }, args)

		expect(errors).toBe('')
		expect(code).toBe(0)
		expect(files).toEqual({ ...library, ...own, ...twist, 'lib/text.ts': fixed })
	})

	test('when there is nothing to fix', () =>
		withFolder({ ...library, ...inApp(MISSING), 'lib/one.ts': 'export {}\n' }, async root => {
			const plain = await runCli(root)

			expect(plain.code).toBe(0)
			expect(plain.output).toContain('⚠ TypeScript could not fully read 1 config')
			expect(await runCli(root, ['--fix'])).toEqual(plain)
			expect(await runCli(root, ['--fix', '--no-cache'])).toEqual(plain)
		}))
})
