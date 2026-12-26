import { describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { findingsIn, namesOf, runCli } from './support/cli.ts'
import { commit, git, withRepository } from './support/repository.ts'
import { config, markedIn, replaceFiles, type Files } from './support/workspace.ts'

const pad = `export const pad = (size?: number) => size\n`
const cut = `export const cut = (size?: number) => size\n`
const newCut = `export const cut = (size?: number) => size // ← size\n`
const usesPad = `import { pad } from './pad'\npad(1)\n`
const leavesOut = `import { cut } from '../cut'\ncut()\n`
const old: Files = { 'src/pad.ts': pad, 'src/main.ts': usesPad }
const cutElsewhere: Files = { ...old, 'src/cut.ts': cut, 'src/uses.ts': `import { cut } from './cut'\ncut(1)\n` }

const newIn = async (root: string, args: string[] = []) => namesOf(await findingsIn(root, ['--new', ...args]))

const expectNew = (before: Files, after: Files) =>
	withRepository(before, async root => {
		const marked = markedIn(after)
		const expectMarked = async () => {
			expect(await newIn(root), 'with the cache').toEqual(marked)
			expect(await newIn(root, ['--no-cache']), 'without the cache').toEqual(marked)
		}
		const all = async () => namesOf(await findingsIn(root))

		git(root, 'checkout', '--quiet', '-b', 'feature')
		await newIn(root)
		replaceFiles(root, before, after)
		await expectMarked()
		expect((await all()).length, 'an old one is there as well').toBeGreaterThan(marked.length)
		commit(root)
		await expectMarked()
	})

describe('--new reports', () => {
	test.each<[string, Files, Files]>([
		['an optional in a file that has an old one', old, { ...old, 'src/pad.ts': `${pad}${newCut}cut(1)\n` }],
		['an optional in a new file', old, { ...old, 'src/cut.ts': `${newCut}cut(1)\n` }],
		[
			'an optional that got its last caller without it removed, in another file',
			{ ...cutElsewhere, 'src/deep/gone.ts': leavesOut },
			{ ...cutElsewhere, 'src/cut.ts': newCut },
		],
		[
			'an optional that a changed caller now passes',
			{ ...cutElsewhere, 'src/deep/other.ts': leavesOut },
			{ ...cutElsewhere, 'src/cut.ts': newCut, 'src/deep/other.ts': leavesOut.replace('()', '(2)') },
		],
		[
			'only what is new in a renamed file',
			{ 'src/pad.ts': `${pad}export const text = 'the same in both'\n`, 'src/main.ts': usesPad },
			{
				'src/fill.ts': `${pad}export const text = 'the same in both'\n${newCut}cut(1)\n`,
				'src/main.ts': usesPad.replace('./pad', './fill'),
			},
		],
		[
			'the null that is new next to an old question mark',
			old,
			{ ...old, 'src/pad.ts': `export const pad = (size?: number | null) => size // ← size\n` },
		],
		[
			'one more of the same function name in the same file',
			{ 'src/main.ts': `{\n${pad.replace('export ', '')}pad(1)\n}\n` },
			{
				'src/main.ts': `{\n${pad.replace('export ', '')}pad(1)\n}\n{\n${pad.replace('export ', '').trim()} // ← size\npad(1)\n}\n`,
			},
		],
		[
			'an optional that is no longer ignored',
			{ ...cutElsewhere, 'src/cut.ts': `// unoptional-ignore\n${cut}` },
			{ ...cutElsewhere, 'src/cut.ts': newCut },
		],
		[
			'an optional in a file that takes the place of a folder',
			{
				...cutElsewhere,
				'src/cut.ts': '',
				'src/uses.ts': '',
				'src/box/index.ts': cut,
				'src/deep/gone.ts': `import { cut } from '../box'\ncut()\n`,
			},
			{ ...cutElsewhere, 'src/cut.ts': '', 'src/uses.ts': '', 'src/box.ts': `${newCut}cut(1)\n` },
		],
		[
			'everything that a new tsconfig covers',
			{
				...old,
				'app/tsconfig.json': config({}, { files: ['empty.ts'] }),
				'app/empty.ts': 'export {}',
				'tsconfig.json': config({}, { include: ['src'] }),
				'app/cut.ts': `${cut}cut(1)\n`,
			},
			{
				...old,
				'app/tsconfig.json': config(),
				'app/empty.ts': 'export {}',
				'tsconfig.json': config({}, { include: ['src'] }),
				'app/cut.ts': `${newCut}cut(1)\n`,
			},
		],
	])('%s', (_, before, after) => expectNew(before, after))
})

describe('--new leaves out', () => {
	test.each<[string, Files, Files]>([
		[
			'an old one that moved in a changed file',
			old,
			{ ...old, 'src/pad.ts': `const text = 'a'\n\n${pad}console.log(text)\n` },
		],
		['an old one with other callers', old, { ...old, 'src/main.ts': `${usesPad}pad(2)\npad(3)\n` }],
		['an old one in a renamed file', old, { 'src/fill.ts': pad, 'src/main.ts': usesPad.replace('./pad', './fill') }],
		[
			'an old one in a renamed folder',
			{ 'src/deep/down/pad.ts': pad, 'src/main.ts': usesPad.replace('./pad', './deep/down/pad') },
			{ 'src/high/up/pad.ts': pad, 'src/main.ts': usesPad.replace('./pad', './high/up/pad') },
		],
	])('%s', (_, before, after) => expectNew(before, after))
})

const packages = (file: string, use: string): Files => ({
	'packages/tsconfig.json': config(),
	'tsconfig.json': config({}, { files: [] }),
	'packages/ui/package.json': `{ "name": "@app/ui", "private": true, "main": "${file}.ts" }`,
	[`packages/ui/${file}.ts`]: `${pad}${cut}`,
	'packages/web/package.json': '{ "name": "@app/web", "private": true }',
	'packages/web/main.ts': `import { cut, pad } from '@app/ui'\npad(1)\ncut(1)\n${use}`,
})

test('--new follows packages, also to a file that is gone, and from a folder in the repository', () =>
	withRepository(packages('old', 'cut()\n'), async root => {
		mkdirSync(join(root, 'node_modules/@app'))
		symlinkSync(join(root, 'packages/ui'), join(root, 'node_modules/@app/ui'), 'junction')
		expect(namesOf(await findingsIn(root))).toEqual(['packages/ui/old.ts:1 size'])
		replaceFiles(root, packages('old', 'cut()\n'), packages('other', ''))
		expect(await newIn(root)).toEqual(['packages/ui/other.ts:2 size'])
		expect(await newIn(join(root, 'packages'))).toEqual(['ui/other.ts:2 size'])
	}))

const mixed = (use: (root: string) => Promise<void>) =>
	withRepository({ ...old, 'src/deep/empty.ts': 'export {}' }, async root => {
		writeFileSync(join(root, 'src/cut.ts'), `${cut}cut(1)\n`)
		writeFileSync(join(root, 'src/deep/trim.ts'), `${cut.replace('cut', 'trim')}trim(1)\n`)
		await use(root)
	})

describe('--new works with', () => {
	test('--fix, which leaves the old ones alone', () =>
		mixed(async root => {
			const { code, output } = await runCli(root, ['--new', '--fix'])

			expect(output).toStartWith('✔ Fixed 2 unnecessary optionals in 2 files.\n')
			expect(output).toContain('Compared with main. 1 older finding is not shown.\n')
			expect(code).toBe(0)
			expect(readFileSync(join(root, 'src/cut.ts'), 'utf8')).toContain('(size: number)')
			expect(readFileSync(join(root, 'src/pad.ts'), 'utf8')).toBe(pad)
		}))

	test('--json, which counts the old ones', () =>
		mixed(async root => {
			const { code, output } = await runCli(root, ['--new', '--json'])
			expect(JSON.parse(output)).toEqual({
				findings: [expect.anything(), expect.anything()],
				summary: { files: 5, fixable: 2, manual: 0, warnings: 0, fixed: 0, suppressed: 0, old: 1 },
			})
			expect(code).toBe(1)
		}))

	test('names of files and folders', () =>
		mixed(async root => {
			expect(await newIn(root, ['src/deep'])).toEqual(['src/deep/trim.ts:1 size'])
			expect(await newIn(root, ['src/pad.ts'])).toEqual([])
			expect(await newIn(root, ['tsconfig.json'])).toEqual(await newIn(root))
		}))

	test('accepted findings, without mistaking a new one for an accepted old one', () =>
		withRepository({ 'src/main.ts': `${pad}pad(1)\n` }, async root => {
			await runCli(root, ['--suppress'])
			commit(root)
			writeFileSync(join(root, 'src/main.ts'), `${cut}cut(1)\n${pad}pad(1)\n`)
			expect(await newIn(root)).toEqual(['src/main.ts:1 size'])
			await runCli(root, ['--suppress'])
			expect(await newIn(root)).toEqual([])
		}))

	test('--tests, also when an old warning became an error', () => {
		const spec = (call: string) => `import { pad, cut } from './pad'\npad()\n${call}\n`
		const both: Files = { 'src/pad.ts': `${pad}${cut}pad(1)\ncut(1)\n`, 'src/pad.test.ts': spec('cut()') }

		return withRepository(both, async root => {
			expect(await findingsIn(root, ['--tests'])).toHaveLength(2)
			writeFileSync(join(root, 'src/pad.test.ts'), spec('cut(2)'))
			expect(await newIn(root, ['--tests'])).toEqual(['src/pad.ts:2 size'])
			expect(await newIn(root)).toEqual(['src/pad.ts:2 size'])
		})
	})

	test('everything but --suppress', () =>
		mixed(async root => {
			const { code, errors } = await runCli(root, ['--new', '--suppress'])

			expect(errors).toBe('Error: --suppress accepts all findings at once. Run it without --new.\n')
			expect(code).toBe(2)
		}))
})
