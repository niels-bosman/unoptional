import { describe, expect, test } from 'bun:test'
import { findingsIn, namesOf, runCli } from './support/cli.ts'
import { check, expectMarked, expectSilencedBy, withFolder, type Files } from './support/workspace.ts'

const flags = ['--tests']
const PICK = `export const pick = (id?: string) => id`
const MAIN = `import { pick } from './pick'\npick('a')`

const files = (declared: string, given: string, test: string): Files => ({
	'src/pick.tsx': `export ${declared} // ← id`,
	'src/main.tsx': `import * as React from 'react'\nimport { pick } from './pick'\n${given}\nexport { React }`,
	'src/pick.test.tsx': `import { pick } from './pick'\n${test}`,
})

describe('with --tests, warns about what only a test needs', () => {
	test.each<[string, Files]>([
		['a parameter', files(`const pick = (id?: string) => id`, `pick('a')`, `pick()`)],
		['a default', files(`const pick = (id = 'b') => id`, `pick('a')`, `pick()`)],
		['undefined', files(`const pick = (id: string | undefined) => id`, `pick('a')`, `pick(undefined)`)],
		['null', files(`const pick = (id: string | null) => id`, `pick('a')`, `pick(null)`)],
		['a field', files(`const pick = (box: { id?: string }) => box.id`, `pick({ id: 'a' })`, `pick({})`)],
		[
			'a field in a cast',
			files(
				`const pick = (box: { id?: string; size: number }) => box.id`,
				`pick({ id: 'a', size: 1 })`,
				`pick({ size: 1 } as Parameters<typeof pick>[0])`,
			),
		],
		[
			'a prop',
			files(
				`const pick = ({ id }: { id?: string }) => <i>{id}</i>`,
				`const Pick = pick\nexport const App = () => pick({ id: 'a' })`,
				`pick({})`,
			),
		],
	])('%s', async (_, project) => {
		const { findings, found, marked } = await check(project, flags)

		expect(found).toEqual(marked)
		expect(findings).toMatchObject([
			{ status: 'warning', neededAt: [expect.stringMatching(/^src\/pick\.test\.tsx:2:\d+$/)] },
		])
		expect((await check(project)).found, 'without --tests').toEqual([])
	})
})

describe('with --tests, stays silent about what', () => {
	const project = {
		'src/pick.ts': `${PICK} // ← id`,
		'src/main.ts': MAIN,
		'src/pick.test.ts': `import { pick } from './pick'\npick()`,
	}
	const after = (code: string) => ({ 'src/more.ts': `import { pick } from './pick'\n${code}` })

	test.each<[string, Files]>([
		['production leaves out too', after(`pick()`)],
		['production may leave out', after(`export const run = (id?: string) => pick(id)`)],
		[
			'hides a missing value in production',
			after(`declare const loose: any\nexport const run = (id: string) => pick(id)\nrun(loose)`),
		],
		[
			'TypeScript needs in production',
			after(`export const run = (use: () => unknown) => use()\nexport const all: Parameters<typeof pick> = []`),
		],
		['is ignored', { 'src/pick.ts': `// unoptional-ignore\n${PICK}` }],
	])('%s', (_, twist) => expectSilencedBy(project, twist, flags))

	test('no production code uses', () =>
		expectMarked(
			{ 'src/pick.ts': PICK, 'src/pick.test.ts': `import { pick } from './pick'\npick()\npick('a')` },
			flags,
		))
})

test('--tests never changes the errors, even when a warning asks more of the same source', async () => {
	const project = {
		'src/pick.ts': `export const pick = (id?: string) => id // ← id\nexport const name = (id = 'b') => id`,
		'src/main.ts': `import { name, pick } from './pick'\nconst load = async (): Promise<string> => JSON.parse('')\ntype Shop = { id: string }\nconst run = (shop: Shop) => [pick(shop.id), name(shop.id)]\nload().then(id => run({ id }))`,
		'src/pick.test.ts': `import { name } from './pick'\nname()`,
	}

	await expectMarked(project)
	await expectMarked(project, flags)
})

const MIXED: Files = {
	'src/pick.ts': `${PICK}\nexport const pad = (size?: number) => size\n`,
	'src/main.ts': `import { pad, pick } from './pick'\npick('a')\npad(1)\n`,
	'src/pick.test.ts': `import { pick } from './pick'\npick()\npick()\n`,
}
const ONLY_WARNINGS = { ...MIXED, 'src/main.ts': `import { pad, pick } from './pick'\npick('a')\npad()\n` }

const run = (project: Files, args: string[]) => withFolder(project, root => runCli(root, args))

describe('a warning', () => {
	test('does not fail the check', async () => {
		const { code, output } = await run(ONLY_WARNINGS, flags)

		expect(code).toBe(0)
		expect(output).toBe(
			'src/pick.ts\n  1:22  warning  `id` of `pick`: remove the `?`, only tests leave it out, as in src/pick.test.ts:2:1  parameter\n\n⚠ 1 optional that only tests need\n  Pass the value in those tests, then run with --fix.\nChecked 3 files in 0.1s.\n',
		)
	})

	test('stands next to an error, which does', async () => {
		const { code, output } = await run(MIXED, flags)

		expect(code).toBe(1)
		expect(output).toContain('  1:22  warning  `id` of `pick`')
		expect(output).toContain('  2:21  error    `size` of `pad`')
		expect(output).toContain('✖ 1 unnecessary optional in 1 file (1 fixable)')
	})

	test('says that only tests pass null', async () => {
		const { output } = await run(files(`const pick = (id: string | null) => id`, `pick('a')`, `pick(null)`), flags)

		expect(output).toContain('remove `| null`, only tests pass `null`, as in src/pick.test.tsx:2:1')
	})

	test('is counted apart, and is left alone by --fix and --suppress', () =>
		withFolder(MIXED, async root => {
			const { output } = await runCli(root, ['--json', '--fix', ...flags])

			expect(JSON.parse(output)).toMatchObject({
				summary: { fixable: 0, manual: 0, warnings: 1, fixed: 1, suppressed: 0 },
				findings: [
					{ name: 'size', status: 'fixed' },
					{ name: 'id', status: 'warning', neededAt: ['src/pick.test.ts:2:1', 'src/pick.test.ts:3:1'] },
				],
			})
			expect((await runCli(root, ['--suppress', ...flags])).output).toContain('Accepted 0 unnecessary optionals')
			expect(namesOf(await findingsIn(root, flags))).toEqual(['src/pick.ts:1 id'])
			expect(namesOf(await findingsIn(root))).toEqual([])
		}))
})
