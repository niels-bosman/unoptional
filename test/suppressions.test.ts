import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './support/cli.ts'
import { withFolder, type Files } from './support/workspace.ts'

const FILE = 'unoptional-suppressions.json'
const one = `const pad = (size?: number) => size\npad(1)\nexport {}\n`
const two = `const cut = (size?: number) => size\ncut(1)\n${one}`

const withSuppressed = (use: (root: string, write: (code: string) => void) => Promise<void>) =>
	withFolder({ 'src/main.ts': one }, async root => {
		expect(await runCli(root, ['--suppress'])).toEqual({
			code: 0,
			errors: '',
			output: `✔ Accepted 1 unnecessary optional in ${FILE}. Only new ones are reported from now on.\nChecked 1 file in 0.1s.\n`,
		})
		expect(readFileSync(join(root, FILE), 'utf8')).toBe(`{\n  "src/main.ts": {\n    "size": 1\n  }\n}\n`)

		await use(root, code => writeFileSync(join(root, 'src/main.ts'), code))
	})

test('accepts what is suppressed, also when it moves', () =>
	withSuppressed(async (root, write) => {
		write(`// one\n// two\n${one}`)

		const { code, output } = await runCli(root)

		expect(output).toBe(`✔ No new unnecessary optionals found. ${FILE} accepts 1.\nChecked 1 file in 0.1s.\n`)
		expect(code).toBe(0)
		expect(JSON.parse((await runCli(root, ['--json'])).output)).toEqual({
			summary: { files: 1, fixable: 0, manual: 0, warnings: 0, fixed: 0, checksRemoved: 0, suppressed: 1 },
			findings: [],
			checksLeft: [],
			uncheckedPackages: [],
			configProblems: [],
		})
	}))

test('reports one more of the same name in the same file', () =>
	withSuppressed(async (root, write) => {
		write(two)

		const { code, output } = await runCli(root)

		expect(output).toContain('✖ 1 unnecessary optional in 1 file (1 fixable)')
		expect(output).not.toContain('suppress')
		expect(code).toBe(1)
	}))

test('reports the same name in another file', () =>
	withSuppressed(async root => {
		writeFileSync(join(root, 'src/other.ts'), one)

		const { code, output } = await runCli(root)

		expect(output).toStartWith('src/other.ts\n  1:14  error')
		expect(output).toContain('✖ 1 unnecessary optional in 1 file (1 fixable)')
		expect(code).toBe(1)
	}))

test('--fix leaves what is suppressed alone', () =>
	withSuppressed(async root => {
		writeFileSync(join(root, 'src/other.ts'), one)

		const { code, output } = await runCli(root, ['--fix'])

		expect(readFileSync(join(root, 'src/main.ts'), 'utf8')).toBe(one)
		expect(readFileSync(join(root, 'src/other.ts'), 'utf8')).toBe(one.replace('?', ''))
		expect(output).toContain('✔ Fixed 1 unnecessary optional in 1 file.')
		expect(code).toBe(0)
	}))

test('--fix --suppress fixes everything it can and suppresses the rest', () =>
	withSuppressed(async (root, write) => {
		write(`const sum = (sizes = [1]) => sizes\nsum([1])\n${one}`)

		expect((await runCli(root, ['--fix', '--suppress'])).code).toBe(0)
		expect(readFileSync(join(root, 'src/main.ts'), 'utf8')).toContain('(size: number)')
		expect(JSON.parse(readFileSync(join(root, FILE), 'utf8'))).toEqual({ 'src/main.ts': { sizes: 1 } })
	}))

test('says when fewer are needed, and lowers the number with --suppress', () =>
	withSuppressed(async (root, write) => {
		write(one.replace('?', ''))

		const { code, output } = await runCli(root)

		expect(output).toBe(
			`✔ No unnecessary optionals found.\n  ${FILE} accepts 1 more than there are. Run with --prune-suppressions to lower it.\nChecked 1 file in 0.1s.\n`,
		)
		expect(code).toBe(0)

		await runCli(root, ['--suppress'])
		expect(readFileSync(join(root, FILE), 'utf8')).toBe('{}\n')
	}))

test.each(['<<<<<<< HEAD\n{}', '[1]', '{ "src/main.ts": 1 }'])('refuses a damaged file: %j', content =>
	withFolder({ 'src/main.ts': one, [FILE]: content }, async root => {
		const { code, errors } = await runCli(root)

		expect(errors).toBe(
			`Error: ${FILE} is damaged. Repair it, or run with --suppress on the whole project to write it again.\n`,
		)
		expect(code).toBe(2)
	}),
)

const acceptedIn = (root: string): unknown => JSON.parse(readFileSync(join(root, FILE), 'utf8'))

describe('--suppress for a part of the project', () => {
	const files: Files = {
		'src/billing/pay.ts': `const sum = (sizes = [1]) => sizes\nsum([1])\n${one}`,
		'src/billing-old/pay.ts': one,
		'src/users/add.ts': one,
	}

	test.each<[string, (root: string) => string]>([
		['a folder', () => 'src/billing'],
		['a folder with a slash behind it', () => './src/billing/'],
		['a file', () => 'src/billing/pay.ts'],
		['an absolute path', root => join(root, 'src/billing')],
	])('fixes what was accepted in %s, and nothing else', (_, path) =>
		withFolder(files, async root => {
			await runCli(root, ['--suppress'])

			const { code, output } = await runCli(root, [path(root), '--fix', '--suppress'])

			expect(output).toStartWith('✔ Fixed 1 unnecessary optional in 1 file.\n')
			expect(output).toContain(`✔ Accepted 1 unnecessary optional in ${FILE}.`)
			expect(code).toBe(0)
			expect(readFileSync(join(root, 'src/billing/pay.ts'), 'utf8')).toContain('(size: number)')
			expect(readFileSync(join(root, 'src/billing-old/pay.ts'), 'utf8')).toBe(one)
			expect(readFileSync(join(root, 'src/users/add.ts'), 'utf8')).toBe(one)
			expect(acceptedIn(root)).toEqual({
				'src/billing-old/pay.ts': { size: 1 },
				'src/billing/pay.ts': { sizes: 1 },
				'src/users/add.ts': { size: 1 },
			})
		}),
	)

	test('accepts only what is there', () =>
		withFolder(files, async root => {
			await runCli(root, ['src/users', '--suppress'])
			expect(acceptedIn(root)).toEqual({ 'src/users/add.ts': { size: 1 } })
			expect((await runCli(root)).output).toContain('✖ 3 unnecessary optionals in 2 files')
		}))

	test('forgets a file without findings, and sorts the rest', () =>
		withFolder(files, async root => {
			await runCli(root, ['src/users', '--suppress'])
			writeFileSync(join(root, 'src/billing/pay.ts'), 'export {}\n')
			await runCli(root, ['src/billing', 'src/billing-old', '--suppress'])
			expect(readFileSync(join(root, FILE), 'utf8')).toBe(
				`{\n  "src/billing-old/pay.ts": {\n    "size": 1\n  },\n  "src/users/add.ts": {\n    "size": 1\n  }\n}\n`,
			)
			writeFileSync(join(root, 'src/users/add.ts'), 'export {}\n')
			await runCli(root, ['src/users', '--suppress'])
			expect(acceptedIn(root)).toEqual({ 'src/billing-old/pay.ts': { size: 1 } })
		}))

	test('refuses a damaged file, because it would lose the rest', () =>
		withFolder({ ...files, [FILE]: '[1]' }, async root => {
			expect((await runCli(root, ['src/users', '--suppress'])).code).toBe(2)
			expect(readFileSync(join(root, FILE), 'utf8')).toBe('[1]')
		}))
})

describe('--prune-suppressions', () => {
	test('forgets what is gone, and still reports what is new', () =>
		withFolder({ 'src/gone.ts': one, 'src/main.ts': two }, async root => {
			await runCli(root, ['--suppress'])
			writeFileSync(join(root, 'src/gone.ts'), 'export {}\n')
			writeFileSync(join(root, 'src/main.ts'), two.replace('(size?', '(size'))
			writeFileSync(join(root, 'src/new.ts'), one)

			const { code, output } = await runCli(root, ['--prune-suppressions'])

			expect(output).toStartWith('src/new.ts\n  1:14  error')
			expect(output).toContain(`✔ Lowered ${FILE} by 2, to what is still there.\n`)
			expect(code).toBe(1)
			expect(acceptedIn(root)).toEqual({ 'src/main.ts': { size: 1 } })
		}))

	test('works together with --fix, which leaves what is accepted alone', () =>
		withFolder({ 'src/gone.ts': one, 'src/main.ts': one }, async root => {
			await runCli(root, ['--suppress'])
			writeFileSync(join(root, 'src/gone.ts'), 'export {}\n')
			writeFileSync(join(root, 'src/new.ts'), one)

			const { code, output } = await runCli(root, ['--fix', '--prune-suppressions'])

			expect(output).toStartWith('✔ Fixed 1 unnecessary optional in 1 file.\n')
			expect(output).toContain(`✔ Lowered ${FILE} by 1,`)
			expect(code).toBe(0)
			expect(readFileSync(join(root, 'src/main.ts'), 'utf8')).toBe(one)
			expect(acceptedIn(root)).toEqual({ 'src/main.ts': { size: 1 } })
		}))

	test('writes nothing when nothing is gone', () =>
		withFolder({ 'src/main.ts': one }, async root => {
			expect((await runCli(root, ['--prune-suppressions'])).output).not.toContain(FILE)
			expect(existsSync(join(root, FILE))).toBe(false)
		}))
})

describe('mentions --suppress', () => {
	const many = (amount: number): Files => ({
		'src/many.ts': `${Array.from({ length: amount }, (_, at) => `const pad${at} = (size?: number) => size\npad${at}(1)`).join('\n')}\nexport {}\n`,
	})
	const HINT = 'Too many to fix now? Run with --suppress'

	test.each([
		[19, false],
		[20, true],
	])('for %d findings: %p', (amount, isExpected) =>
		withFolder(many(amount), async root => {
			expect((await runCli(root)).output.includes(HINT)).toBe(isExpected)
		}),
	)

	test('but not in a project that already accepted some', () =>
		withFolder({ ...many(20), 'src/main.ts': one }, async root => {
			await runCli(root, ['src/main.ts', '--suppress'])

			const { output } = await runCli(root)

			expect(output).toContain('✖ 20 unnecessary optionals')
			expect(output).not.toContain(HINT)
		}))
})
