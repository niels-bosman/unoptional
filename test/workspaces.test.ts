import { describe, expect, test } from 'bun:test'
import { runCli } from './support/cli.ts'
import { check, config, expectMarked, expectSilencedBy, withFolder, type Files } from './support/workspace.ts'

const library = {
	'packages/boxes/package.json': `{ "name": "@shop/boxes", "private": true }`,
	'packages/boxes/tsconfig.json': config(),
	'packages/boxes/src/index.ts': `export type Box = { width: number; height?: number } // ← height\nexport const pad = (text: string, size = 2) => text.padEnd(size) // ← size`,
}
const user = (name: string, code: string): Files => ({
	[`packages/${name}/package.json`]: `{ "name": "@shop/${name}", "private": true }`,
	[`packages/${name}/tsconfig.json`]: config({ paths: { '@shop/boxes': ['../boxes/src/index.ts'] } }),
	[`packages/${name}/src/main.ts`]: code,
})
const monorepo: Files = {
	...library,
	...user(
		'web',
		`import { pad, type Box } from '@shop/boxes'\nexport const box: Box = { width: 1, height: 1 }\npad('a', 1)`,
	),
}

describe('counts every use in a monorepo', () => {
	test('reports what every package supplies', () => expectMarked(monorepo))

	test.each<[string, Files]>([
		[
			'another package leaves it out',
			user('api', `import { pad, type Box } from '@shop/boxes'\nexport const box: Box = { width: 1 }\npad('a')`),
		],
		['the package is published', { 'packages/boxes/package.json': `{ "name": "@shop/boxes" }` }],
		['its package.json is damaged', { 'packages/boxes/package.json': `{ "private": true,` }],
		[
			'another package reads it from build output',
			{
				...user('api', `import { pad, type Box } from '@shop/boxes'\nexport const box: Box = { width: 1 }\npad('a')`),
				'packages/api/tsconfig.json': config({ paths: { '@shop/boxes': ['../boxes/dist/index.d.ts'] } }),
				'packages/boxes/dist/index.d.ts': `export type Box = { width: number; height?: number }\nexport declare const pad: (text: string, size?: number) => string`,
			},
		],
		[
			'another package cannot resolve it',
			{
				...user('api', `import { pad, type Box } from '@shop/boxes'\nexport const box: Box = { width: 1 }\npad('a')`),
				'packages/api/tsconfig.json': config(),
			},
		],
		[
			'plain JavaScript that no config covers uses it',
			{
				'scripts/run.mjs': `import { pad } from '../packages/boxes/src/index.ts'\n/** @type {import('../packages/boxes/src/index.ts').Box} */\nexport const box = { width: 1 }\npad('a')`,
			},
		],
		[
			'a template that no config covers uses it',
			{ 'docs/Page.svelte': `<script lang="ts">\nimport { pad, type Box } from '@shop/boxes'\n</script>` },
		],
	])('stays silent when %s', (_, twist) => expectSilencedBy(monorepo, twist))

	test('reports what a solution tsconfig refers to', () =>
		expectMarked({
			'tsconfig.json': `{ "files": [], "references": [{ "path": "./tsconfig.app.json" }, { "path": "./tsconfig.node.json" }] }`,
			'tsconfig.app.json': config({ composite: true, noEmit: false }, { include: ['src'] }),
			'tsconfig.node.json': config({ composite: true, noEmit: false }, { include: ['tools'] }),
			'src/main.ts': `const pad = (text: string, size = 2) => text.padEnd(size) // ← size\npad('a', 1)\nexport {}`,
			'tools/build.ts': `const run = (task: string, times = 2) => task.repeat(times) // ← times\nrun('a', 1)\nexport {}`,
		}))

	test('reads loosely configured projects strictly', () =>
		expectMarked({
			'tsconfig.json': config({ strict: false }),
			'src/main.ts': `const pick = (id?: string) => id\nconst list: string[] = []\nconst find = (): string | undefined => undefined\npick(find())\npick(list[0])\nexport {}`,
		}))
})

describe('stays silent when a module is reached as a whole', () => {
	const files: Files = {
		'src/page.ts': `export type Box = { height?: number } // ← height\nexport const open = (box: Box, wide?: boolean) => [box, wide] // ← wide`,
		'src/main.ts': `import { open } from './page'\nopen({ height: 1 }, true)`,
	}

	test.each<[string, Files]>([
		['through a dynamic import', { 'src/more.ts': `export const load = () => import('./page')` }],
		[
			'through a dynamic import with a variable',
			{
				'src/more.ts':
					'export const load = (name: string) => import(`./${name}`)\nexport const names = ["open"]\nexport type Box = {}',
			},
		],
		[
			'through import.meta.glob',
			{
				'src/more.ts': `export const pages = import.meta.glob('./pag*.ts')`,
				'src/env.d.ts': `interface ImportMeta { glob(pattern: string): Record<string, unknown> }`,
			},
		],
		[
			'through a namespace that is passed on',
			{ 'src/more.ts': `import * as page from './page'\nexport const pages = { page }` },
		],
		[
			'through a namespace behind a re-export',
			{
				'src/all.ts': `export * from './page'`,
				'src/more.ts': `import * as all from './all'\nexport const pages = Object.values(all)`,
			},
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))

	test('but still reports it when a namespace only reads members', () =>
		expectMarked({ ...files, 'src/more.ts': `import * as page from './page'\npage.open({ height: 1 }, true)` }))
})

describe('in a monorepo large enough for several threads', () => {
	const code = `import { pad, type Box } from '@shop/boxes'\nexport const box: Box = { width: 1, height: 1 }\npad('a', 1)`
	const large: Files = {
		...library,
		...Object.fromEntries(Array.from({ length: 15 }, (_, index) => Object.entries(user(`app-${index}`, code))).flat()),
	}

	test('reports what every package supplies, and counts all of them', async () => {
		const { findings, found, marked } = await check(large)

		expect(found).toEqual(marked)
		expect(findings.map(({ callers }) => callers)).toEqual([15, 15])
	})

	test('stays silent when one package leaves it out', () =>
		expectSilencedBy(
			large,
			user('app-7', `import { pad, type Box } from '@shop/boxes'\nexport const box: Box = { width: 1 }\npad('a')`),
		))

	test('stays silent when one package would no longer compile', () =>
		expectSilencedBy(
			large,
			user(
				'app-9',
				`import { pad, type Box } from '@shop/boxes'\nconst loose = (): { width: number; height?: number } => ({ width: 1 })\nexport const box: Box = loose()\npad('a', ...([] as number[]))`,
			),
		))

	test('reports a usage error from another thread', async () => {
		const mapped = config({}, { contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }] })
		const files = {
			...large,
			'packages/app-3/tsconfig.json': mapped,
			'packages/app-3/src/App.vue': '<template><i /></template>',
		}
		const { code, errors } = await withFolder(files, root => runCli(root))

		expect(errors).toBe(
			'packages/app-3/tsconfig.json uses content mappers, which run code from your dependencies. Pass --runExternalCode to allow that.\n',
		)
		expect(code).toBe(2)
	})
})
