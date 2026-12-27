import { describe, expect, test } from 'bun:test'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './support/cli.ts'
import { config, withFolder, type Files } from './support/workspace.ts'

const manifest = (name: string, rest: object = {}) => JSON.stringify({ name, version: '1.0.0', ...rest })
const optional = `export const price = (amount: number, currency?: string) => amount + (currency ?? 'EUR')\n`
const uses = `import { price } from './price'\nprice(1, 'USD')\nprice(2, 'EUR')\n`
const shop: Files = { 'package.json': manifest('shop'), 'src/price.ts': optional, 'src/use.ts': uses }
const found: Files = { 'src/own.ts': `const pad = (size?: number) => size\npad(1)\nexport {}\n` }

const because = (which: string, advice: string) =>
	`ℹ Exports of ${which} were not checked, because others may import them. If nobody does, ${advice}.\n`
const ADVICE = 'put "private": true in package.json'
const SHOP = because('`shop`', ADVICE)

const outputOf = (files: Files, args: string[] = []) =>
	withFolder(files, async root => {
		const first = await runCli(root, args)

		expect(first.errors).toBe('')
		expect(await runCli(root, args), 'from the cache').toEqual(first)
		expect(await runCli(root, ['--no-cache', ...args]), 'without the cache').toEqual(first)

		return first
	})
const skippedIn = async (files: Files, args: string[] = []) => {
	const { output } = await outputOf(files, args)

	return output.split('\n').filter(line => line.startsWith('ℹ') || line.startsWith('⚠'))
}
const jsonOf = async (files: Files): Promise<unknown> => JSON.parse((await outputOf(files, ['--json'])).output)

describe('says that exports of a package were not checked', () => {
	test('when that can have hidden a finding', async () => {
		expect(await outputOf(shop)).toEqual({
			code: 0,
			errors: '',
			output: `✔ No unnecessary optionals found.\n${SHOP}Checked 2 files in 0.1s.\n`,
		})
	})

	test('as JSON', async () => {
		expect(await jsonOf(shop)).toMatchObject({
			findings: [],
			uncheckedPackages: [{ name: 'shop', manifest: 'package.json', optionals: 1, publishFields: [] }],
			configProblems: [],
		})
	})

	test('next to findings, and with --fix and --suppress', () =>
		withFolder({ ...shop, ...found }, async root => {
			const [plain, fixed] = [await runCli(root), await runCli(root, ['--fix'])]

			expect(plain.code).toBe(1)
			expect(plain.output).toEndWith(`${SHOP}Checked 3 files in 0.1s.\n`)
			expect(fixed.output).toStartWith('✔ Fixed 1 unnecessary optional in 1 file.\n')
			expect(fixed.output).toEndWith(`${SHOP}Checked 3 files in 0.1s.\n`)
			writeFileSync(join(root, 'src/own.ts'), found['src/own.ts'] ?? '')
			expect((await runCli(root, ['--suppress'])).output).toEndWith(`${SHOP}Checked 3 files in 0.1s.\n`)
		}))

	test('until the package is private', () =>
		withFolder(shop, async root => {
			expect((await runCli(root)).output).toContain(SHOP)
			writeFileSync(join(root, 'package.json'), manifest('shop', { private: true }))

			const { code, output } = await runCli(root)

			expect(code).toBe(1)
			expect(output).toContain('`currency` of `price`')
			expect(output).not.toContain('ℹ')
		}))

	test.each<[string, Files]>([
		['a function', {}],
		[
			'a type',
			{
				'src/price.ts': 'export type Box = { size?: number }',
				'src/use.ts': `import type { Box } from './price'\nexport const box: Box = { size: 1 }`,
			},
		],
		[
			'a type that only an exported function takes',
			{
				'src/price.ts': `type Box = { size?: number }\nexport const open = (box: Box) => box.size`,
				'src/use.ts': `import { open } from './price'\nopen({ size: 1 })`,
			},
		],
	])('for %s', async (_, twist) => {
		expect(await skippedIn({ ...shop, ...twist })).toEqual([SHOP.trim()])
	})

	test.each<[string, Files, string[]]>([
		[
			'exports no optionals',
			{ 'src/price.ts': 'export const price = (amount: number, currency: string) => amount + currency' },
			[],
		],
		['has a caller that leaves it out', { 'src/more.ts': `import { price } from './price'\nprice(1)` }, []],
		['has no caller that passes it', { 'src/use.ts': 'export {}' }, []],
		['wants to keep it optional', { 'src/price.ts': `// unoptional-ignore\n${optional}` }, []],
		['is not in the files that were asked for', found, ['src/own.ts']],
	])('but not when it %s', async (_, twist, args) => {
		expect(await skippedIn({ ...shop, ...twist }, args)).toEqual([])
	})
})

describe('gives advice that works', () => {
	test.each([
		[{ private: true, files: ['dist'] }, '"files"'],
		[{ private: true, publishConfig: { access: 'public' } }, '"publishConfig"'],
		[{ files: ['dist'], publishConfig: { access: 'public' } }, '"files" or "publishConfig"'],
	])('for a package with %j', async (fields, names) => {
		const files = { ...shop, 'package.json': manifest('shop', fields) }

		expect(await skippedIn(files)).toEqual([
			because('`shop`', `package.json needs "private": true and no ${names}`).trim(),
		])
	})

	const member = (name: string, fields: object, count: number): Files => ({
		[`packages/${name}/package.json`]: manifest(name, fields),
		[`packages/${name}/price.ts`]: Array.from({ length: count }, (_, at) =>
			optional.replace('price', `price${at}`),
		).join(''),
		[`packages/${name}/use.ts`]: Array.from(
			{ length: count },
			(_, at) => `import { price${at} } from './price'\nprice${at}(1, 'USD')\n`,
		).join(''),
	})

	test('in one line for many packages, with those that have the most first', async () => {
		const files = {
			...member('a', {}, 1),
			...member('b', { files: [] }, 3),
			...member('c', {}, 2),
			...member('d', {}, 1),
		}

		expect(await skippedIn(files)).toEqual([
			because(
				'4 packages, such as `b`, `c` and `a`,',
				'their package.json needs "private": true and no "files"',
			).trim(),
		])
		expect(await skippedIn({ ...member('a', {}, 1), ...member('c', {}, 2) })).toEqual([
			because('`c` and `a`', 'put "private": true in their package.json').trim(),
		])
	})

	test('for a private package whose type another package exports', async () => {
		const files = {
			'packages/box/package.json': manifest('box', { private: true }),
			'packages/box/box.ts': 'export type Box = { size?: number }',
			'packages/ui/package.json': manifest('ui'),
			'packages/ui/open.ts': `import type { Box } from '../box/box'\nexport const open = (box: Box) => box.size`,
			'packages/ui/use.ts': `import { open } from './open'\nopen({ size: 1 })`,
		}

		expect(await skippedIn(files)).toEqual([because('`ui`', ADVICE).trim()])
	})

	test('for a package without a name', async () => {
		expect(await skippedIn({ ...shop, 'package.json': '{}' })).toEqual([because('`package.json`', ADVICE).trim()])
	})
})

describe('warns about a config that TypeScript cannot fully read', () => {
	const warning = (count: string, ...lines: string[]) =>
		[
			`⚠ TypeScript could not fully read ${count}`,
			'  The check went on without the rest, so a finding can be missing or wrong.',
			...lines.map(line => `  ${line}`),
			'',
		].join('\n')
	const MISSING = '{ "extends": "@tsconfig/node24/tsconfig.json" }'
	const NOT_FOUND = `File '@tsconfig/node24/tsconfig.json' not found.`

	test.each<[string, Files, string]>([
		[
			'is not valid JSON',
			{ 'tsconfig.json': '{"compilerOptions":{"strict":true,,}' },
			'tsconfig.json: Property assignment expected.',
		],
		['extends a package that is not installed', { 'tsconfig.json': MISSING }, `tsconfig.json: ${NOT_FOUND}`],
		[
			'extends a file that is not there',
			{ 'tsconfig.json': '{ "extends": "./base.json" }' },
			`tsconfig.json: Cannot read file 'base.json'.`,
		],
		[
			'extends a config that is not valid JSON',
			{ 'tsconfig.json': '{ "extends": "./base.json" }', 'base.json': '{,}' },
			'base.json: Property assignment expected.',
		],
	])('because it %s', async (_, twist, line) => {
		const { code, output } = await outputOf({ ...found, ...twist })

		expect(code).toBe(1)
		expect(output).toEndWith(`${warning('1 config', line)}Checked 1 file in 0.1s.\n`)
	})

	test('as JSON', async () => {
		expect(await jsonOf({ ...found, 'tsconfig.json': MISSING })).toMatchObject({
			uncheckedPackages: [],
			configProblems: [{ config: 'tsconfig.json', problem: NOT_FOUND }],
		})
	})

	test('once for a config that others extend', async () => {
		const files = {
			'base/tsconfig.json': MISSING,
			'a/tsconfig.json': '{ "extends": "../base/tsconfig.json" }',
			'a/one.ts': 'export {}',
		}

		expect((await outputOf(files)).output).toContain(warning('1 config', `base/tsconfig.json: ${NOT_FOUND}`))
	})

	test('without a long list', async () => {
		const folders = ['a', 'b', 'c', 'd', 'e']
		const files: Files = {
			...Object.fromEntries(folders.map(at => [`${at}/tsconfig.json`, MISSING])),
			...Object.fromEntries(folders.map(at => [`${at}/one.ts`, 'export {}'])),
		}
		const lines = folders.slice(0, 3).map(at => `${at}/tsconfig.json: ${NOT_FOUND}`)

		expect((await outputOf(files)).output).toContain(
			warning('5 configs', ...lines, 'And 2 more. Run with --json to see all.'),
		)
	})

	test('until what it extends is there', () =>
		withFolder({ ...found, 'tsconfig.json': '{ "extends": "./base.json" }' }, async root => {
			expect((await runCli(root)).output).toContain('⚠')
			writeFileSync(join(root, 'base.json'), config())
			expect((await runCli(root)).output).not.toContain('⚠')
			rmSync(join(root, 'base.json'))
			expect((await runCli(root)).output).toContain('⚠')
		}))

	test.each([
		{ baseUrl: '.' },
		{ moduleResolution: 'node' },
		{ module: 'commonjs', moduleResolution: 'node10', target: 'es5' },
		{ notAnOption: true },
	])('but not about the options %j', async options => {
		expect(await skippedIn({ ...found, 'tsconfig.json': config(options) })).toEqual([])
	})

	test('but not about comments, trailing commas or an empty file', async () => {
		expect(
			await skippedIn({ ...found, 'tsconfig.json': '{\n// strict\n"compilerOptions": { "strict": true, }, }' }),
		).toEqual([])
		expect(await skippedIn({ ...found, 'tsconfig.json': '' })).toEqual([])
	})
})
