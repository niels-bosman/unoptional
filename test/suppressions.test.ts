import { expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './support/cli.ts'
import { withFolder } from './support/workspace.ts'

const FILE = 'unoptional-suppressions.json'
const one = `const pad = (size?: number) => size\npad(1)\nexport {}\n`
const two = `const cut = (size?: number) => size\ncut(1)\n${one}`

/** A folder with `one` in it, and that one suppressed. */
const withSuppressed = (use: (root: string, write: (code: string) => void) => Promise<void>) =>
	withFolder({ 'src/main.ts': one }, async root => {
		expect(await runCli(root, ['--suppress'])).toEqual({
			code: 0,
			errors: '',
			output: `No new ones. ${FILE} accepts 1 unnecessary optional.\n`,
		})
		expect(readFileSync(join(root, FILE), 'utf8')).toBe(`{\n  "src/main.ts": {\n    "size": 1\n  }\n}\n`)

		await use(root, code => writeFileSync(join(root, 'src/main.ts'), code))
	})

test('accepts what is suppressed, also when it moves', () =>
	withSuppressed(async (root, write) => {
		write(`// one\n// two\n${one}`)

		const { code, output } = await runCli(root)

		expect(output).toBe(`No new ones. ${FILE} accepts 1 unnecessary optional.\n`)
		expect(code).toBe(0)
		expect((await runCli(root, ['--json'])).output).toBe('[]\n')
	}))

test('reports one more of the same name in the same file', () =>
	withSuppressed(async (root, write) => {
		write(two)

		const { code, output } = await runCli(root)

		expect(output).toContain('Found 1 unnecessary optional.')
		expect(output).not.toContain('suppress')
		expect(code).toBe(1)
	}))

test('reports the same name in another file', () =>
	withSuppressed(async root => {
		writeFileSync(join(root, 'src/other.ts'), one)

		const { code, output } = await runCli(root)

		expect(output).toStartWith('src/other.ts:1:14')
		expect(output).toContain('Found 1 unnecessary optional.')
		expect(code).toBe(1)
	}))

test('--fix leaves what is suppressed alone', () =>
	withSuppressed(async root => {
		writeFileSync(join(root, 'src/other.ts'), one)

		const { code, output } = await runCli(root, ['--fix'])

		expect(readFileSync(join(root, 'src/main.ts'), 'utf8')).toBe(one)
		expect(readFileSync(join(root, 'src/other.ts'), 'utf8')).toBe(one.replace('?', ''))
		expect(output).toContain('Fixed 1 unnecessary optional.')
		expect(code).toBe(0)
	}))

test('--fix --suppress fixes everything it can and suppresses the rest', () =>
	withSuppressed(async (root, write) => {
		write(`const sum = (sizes = [1]) => sizes\nsum([1])\n${one}`)

		expect((await runCli(root, ['--fix', '--suppress'])).code).toBe(0)
		expect(readFileSync(join(root, 'src/main.ts'), 'utf8')).toContain('(size: number)')
		expect(JSON.parse(readFileSync(join(root, FILE), 'utf8'))).toEqual({ 'src/main.ts': { sizes: 1 } })
	}))

test('says when fewer are needed, and lowers the number on request', () =>
	withSuppressed(async (root, write) => {
		write(one.replace('?', ''))

		const { code, output } = await runCli(root)

		expect(output).toBe(
			`No unnecessary optionals found.\n${FILE} accepts 1 more than there are. Run with --suppress to lower it.\n`,
		)
		expect(code).toBe(0)

		await runCli(root, ['--suppress'])
		expect(readFileSync(join(root, FILE), 'utf8')).toBe('{}\n')
	}))

test.each(['<<<<<<< HEAD\n{}', '[1]', '{ "src/main.ts": 1 }'])('refuses a damaged file: %j', content =>
	withFolder({ 'src/main.ts': one, [FILE]: content }, async root => {
		const { code, errors } = await runCli(root)

		expect(errors).toBe(`${FILE} is damaged. Repair it, or run with --suppress to write it again.\n`)
		expect(code).toBe(2)
	}),
)
