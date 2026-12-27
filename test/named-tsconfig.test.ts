import { describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './support/cli.ts'
import { config, withFolder, type Files } from './support/workspace.ts'

const FILE = 'unoptional-suppressions.json'
const NAMED = 'a/tsconfig.json'

const filesWith = (name: string): Files => ({
	'tsconfig.json': config({}, { files: [] }),
	'a/tsconfig.json': config(),
	'a/price.ts': `export const price = (amount: number, currency?: string) => amount + (currency ?? 'EUR')\n`,
	'a/use.ts': `import { price } from './price'\nprice(1, 'USD')\nprice(2, 'EUR')\n`,
	'b/tsconfig.json': config(),
	'b/name.ts': `export const ${name} = (first: string, last?: string) => first + (last ?? '')\n`,
	'b/use.ts': `import { ${name} } from './name'\n${name}('a', 'b')\n${name}('c', 'd')\n`,
})
const both = { 'a/price.ts': { currency: 1 }, 'b/name.ts': { last: 1 } }

const acceptedIn = (root: string): unknown => JSON.parse(readFileSync(join(root, FILE), 'utf8'))

const withAccepted = (name: string, use: (root: string) => Promise<void>) =>
	withFolder(filesWith(name), async root => {
		await runCli(root, ['--suppress'])
		expect(acceptedIn(root)).toEqual(both)
		await use(root)
	})

describe.each([
	['names that only one project uses', 'label', 1],
	['a name that both projects use', 'price', 0],
])('a named tsconfig keeps what was accepted, with %s', (_, name, seen) => {
	test('and does not say that there are fewer', () =>
		withAccepted(name, async root => {
			const { code, output } = await runCli(root, [NAMED])

			expect(output).toStartWith('✔ No ')
			expect(output.includes(`accepts ${seen}.`)).toBe(seen > 0)
			expect(output).not.toContain('--prune-suppressions')
			expect(code).toBe(0)
		}))

	test('and refuses --prune-suppressions', () =>
		withAccepted(name, async root => {
			const { code, errors } = await runCli(root, [NAMED, '--prune-suppressions'])

			expect(errors).toBe(
				'Error: --prune-suppressions looks at all accepted findings. Run it without files, folders or a tsconfig.json.\n',
			)
			expect(code).toBe(2)
			expect(acceptedIn(root)).toEqual(both)
		}))

	test.each([[[NAMED]], [[NAMED, 'a']]])('with --suppress for %j', args =>
		withAccepted(name, async root => {
			expect((await runCli(root, [...args, '--suppress'])).code).toBe(0)
			expect(acceptedIn(root)).toEqual(both)
			expect((await runCli(root)).code).toBe(0)
		}),
	)
})

describe('--suppress with a named tsconfig', () => {
	const second = `export const round = (amount: number, currency?: string) => [amount, currency]\nround(1, 'USD')\n`
	const third = `export const join = (toString?: string, by?: string) => [toString, by]\njoin('a', 'b')\n`

	test('adds what is new, and sorts it', () =>
		withAccepted('label', async root => {
			writeFileSync(join(root, 'a/price.ts'), `${filesWith('label')['a/price.ts']}${second}${third}`)
			expect((await runCli(root, [NAMED])).output).toContain('✖ 3 unnecessary optionals in 1 file')
			expect((await runCli(root, [NAMED, '--suppress'])).output).toContain('Accepted 4 unnecessary optionals')
			expect(readFileSync(join(root, FILE), 'utf8')).toBe(
				`${JSON.stringify({ 'a/price.ts': { by: 1, currency: 2, toString: 1 }, 'b/name.ts': { last: 1 } }, null, 2)}\n`,
			)
			expect((await runCli(root)).code).toBe(0)
		}))

	test('adds only what is in the folder that is named too', () =>
		withAccepted('label', async root => {
			writeFileSync(join(root, 'a/price.ts'), `${filesWith('label')['a/price.ts']}${second}`)
			writeFileSync(join(root, 'a/round.ts'), second)
			await runCli(root, [NAMED, 'a/round.ts', '--suppress'])
			expect(acceptedIn(root)).toEqual({ ...both, 'a/round.ts': { currency: 1 } })
		}))

	test('fixes what was accepted, and leaves its entry to a full run', () =>
		withAccepted('label', async root => {
			expect((await runCli(root, [NAMED, '--fix', '--suppress'])).output).toStartWith('✔ Fixed 1 unnecessary optional')
			expect(readFileSync(join(root, 'a/price.ts'), 'utf8')).toContain('currency: string')
			expect(acceptedIn(root)).toEqual(both)
			expect((await runCli(root)).output).toContain('accepts 1 more than there are. Run with --prune-suppressions')
		}))

	test('refuses a damaged file, because it would lose the rest', () =>
		withFolder({ ...filesWith('label'), [FILE]: '[1]' }, async root => {
			const { code, errors } = await runCli(root, [NAMED, '--suppress'])

			expect(errors).toContain(`${FILE} is damaged.`)
			expect(code).toBe(2)
			expect(readFileSync(join(root, FILE), 'utf8')).toBe('[1]')
		}))
})

describe('a full run still', () => {
	const withOneGone = (use: (root: string) => Promise<void>) =>
		withAccepted('label', async root => {
			writeFileSync(join(root, 'b/name.ts'), `export const label = (first: string, last: string) => first + last\n`)
			await use(root)
		})

	test('lowers the file with --prune-suppressions', () =>
		withOneGone(async root => {
			expect((await runCli(root, ['--prune-suppressions'])).output).toContain(`✔ Lowered ${FILE} by 1,`)
			expect(acceptedIn(root)).toEqual({ 'a/price.ts': { currency: 1 } })
		}))

	test('writes the file again with --suppress', () =>
		withOneGone(async root => {
			await runCli(root, ['--suppress'])
			expect(acceptedIn(root)).toEqual({ 'a/price.ts': { currency: 1 } })
		}))

	test('writes a damaged file again with --suppress', () =>
		withFolder({ ...filesWith('label'), [FILE]: '[1]' }, async root => {
			expect((await runCli(root, ['--suppress'])).code).toBe(0)
			expect(acceptedIn(root)).toEqual(both)
		}))
})
