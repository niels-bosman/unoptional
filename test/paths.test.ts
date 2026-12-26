import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findingsIn, namesOf, runCli } from './support/cli.ts'
import { withFolder, type Files } from './support/workspace.ts'

const files: Files = {
	'src/lib/pad.ts': 'export const pad = (size?: number) => size\n',
	'src/lib/cut.ts': 'export const cut = (size?: number) => size\n',
	'src/library.ts': 'export const trim = (size?: number) => size\n',
	'src/app/main.ts': `import { cut } from '../lib/cut'\nimport { pad } from '../lib/pad'\nimport { trim } from '../library'\ncut(1)\npad(1)\ntrim(1)\n`,
	'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'esnext', types: [] }, include: ['src'] }),
}
const [CUT, PAD, TRIM] = ['src/lib/cut.ts:1 size', 'src/lib/pad.ts:1 size', 'src/library.ts:1 size']
const foundIn = (root: string, args: string[]) => findingsIn(root, args).then(namesOf)

describe('reports only what is named, with callers from everywhere', () => {
	test.each<[string, string[], string[]]>([
		['a file', ['src/lib/pad.ts'], [PAD]],
		['two files', ['src/lib/pad.ts', 'src/library.ts'], [PAD, TRIM]],
		['a folder', ['src/lib'], [CUT, PAD]],
		['a folder with a slash behind it', ['./src/lib/'], [CUT, PAD]],
		['the project itself', ['.'], [CUT, PAD, TRIM]],
		['a file next to a tsconfig', ['tsconfig.json', 'src/lib/pad.ts'], [PAD]],
		['a file with nothing to report', ['src/app/main.ts'], []],
	])('%s', (_, args, expected) =>
		withFolder(files, async root => {
			expect(await foundIn(root, args)).toEqual(expected)
		}),
	)

	test('an absolute path, as lint-staged passes it', () =>
		withFolder(files, async root => {
			expect(await foundIn(root, [join(root, 'src/lib/pad.ts')])).toEqual([PAD])
		}))

	test('but not when a caller elsewhere leaves it out', () =>
		withFolder({ ...files, 'src/app/other.ts': `import { pad } from '../lib/pad'\npad()\n` }, async root => {
			expect(await foundIn(root, ['src/lib'])).toEqual([CUT])
		}))
})

test('--fix changes only what is named', () =>
	withFolder(files, async root => {
		const { code, output } = await runCli(root, ['--fix', 'src/lib/pad.ts'])

		expect(output).toContain('✔ Fixed 1 unnecessary optional in 1 file.')
		expect(code).toBe(0)
		expect(readFileSync(join(root, 'src/lib/pad.ts'), 'utf8')).toBe('export const pad = (size: number) => size\n')
		expect(await foundIn(root, [])).toEqual([CUT, TRIM])
	}))

test('--fix leaves alone what only works together with a change elsewhere', () => {
	const base = 'export interface Box { size?: number }\nexport const show = (box: Box) => box.size\n'
	const linked: Files = {
		'src/base.ts': base,
		'src/named.ts': `import type { Box } from './base'\ninterface Named extends Box { name: string; size?: number }\nexport const show = (box: Named) => [box.name, box.size]\n`,
		'src/main.ts': `import { show } from './base'\nimport { show as showNamed } from './named'\nshow({ size: 1 })\nshowNamed({ name: 'a', size: 1 })\n`,
	}

	return withFolder(linked, async root => {
		expect(await foundIn(root, [])).toEqual(['src/base.ts:1 size', 'src/named.ts:2 size'])

		const { code, output } = await runCli(root, ['--fix', 'src/base.ts'])

		expect(readFileSync(join(root, 'src/base.ts'), 'utf8')).toBe(base)
		expect(output).toContain('✖ 1 unnecessary optional in 1 file (1 by hand)')
		expect(code).toBe(1)
	})
})

test('knows accepted findings outside of what is named', () =>
	withFolder(files, async root => {
		await runCli(root, ['--suppress'])
		const { code, output } = await runCli(root, ['src/lib/pad.ts'])

		expect(output).toStartWith('✔ No new unnecessary optionals found. unoptional-suppressions.json accepts 3.\n')
		expect(code).toBe(0)
	}))

test.each<[string, string[], string]>([
	['a file that does not exist', ['src/nope.ts'], 'Error: src/nope.ts does not exist.\n'],
	[
		'a file that no tsconfig covers',
		['src/lib', 'vite.config.ts'],
		'Error: No tsconfig covers vite.config.ts, so it was not checked.\n',
	],
	['a folder that no tsconfig covers', ['docs'], 'Error: No tsconfig covers docs, so it was not checked.\n'],
	[
		'--prune-suppressions, which looks at everything',
		['--prune-suppressions', 'src/lib'],
		'Error: --prune-suppressions looks at all accepted findings.',
	],
])('exits with 2 for %s', (_, args, message) =>
	withFolder({ ...files, 'docs/a.md': '# A\n', 'vite.config.ts': 'export default {}\n' }, async root => {
		const { code, errors } = await runCli(root, args)

		expect(errors).toStartWith(message)
		expect(code).toBe(2)
	}),
)
