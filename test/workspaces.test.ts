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

test('reads a project that imports JSON', () =>
	expectMarked({
		'tsconfig.json': config({ resolveJsonModule: true }),
		'src/sizes.json': '{ "height": 1 }',
		'src/main.ts': `import sizes from './sizes.json'\ntype Box = { height?: number } // ← height\nexport const box: Box = { height: sizes.height }`,
	}))

describe('keeps projects apart when they cannot share one program', () => {
	const pad = (call: string, mark = '') =>
		`function pad(text: string, size = 2) { return text.padEnd(size) }${mark}\n${call}`
	const one = 'packages/one'
	const two = 'packages/two'

	test('because their scripts declare the same global', () =>
		expectMarked({
			[`${one}/tsconfig.json`]: config(),
			[`${one}/main.ts`]: pad(`pad('a', 1)`, ' // ← size'),
			[`${two}/tsconfig.json`]: config(),
			[`${two}/main.ts`]: pad(`pad('a')`),
		}))

	test('because their paths point into their own folder', () => {
		const paths = config({ paths: { '@/*': ['./*'] } })
		const main = (call: string) => `import { pad } from '@/pad'\n${call}`

		return expectMarked({
			[`${one}/tsconfig.json`]: paths,
			[`${one}/pad.ts`]: `export const pad = (text: string, size = 2) => text.padEnd(size) // ← size`,
			[`${one}/main.ts`]: main(`pad('a', 1)`),
			[`${two}/tsconfig.json`]: paths,
			[`${two}/pad.ts`]: `export const pad = (text: string, size = 2) => text.padEnd(size)`,
			[`${two}/main.ts`]: main(`pad('a')`),
		})
	})

	const kit = (isStrict: boolean): Files => ({
		'node_modules/kit/package.json': `{ "name": "kit" }`,
		'node_modules/kit/client.d.ts': `type IsStrict = ${isStrict}`,
	})
	const ownTypes = (isStrict: boolean): Files => ({ 'types/kit/index.d.ts': `type IsStrict = ${isStrict}` })
	const reference = { 'env.d.ts': `/// <reference types="kit/client" />\n` }

	test.each<[string, (isStrict: boolean) => Files, object]>([
		['their settings load another version of a package', kit, { types: ['kit/client'] }],
		['a declaration file loads another version of a package', isStrict => ({ ...kit(isStrict), ...reference }), {}],
		['their settings load types from their own folder', ownTypes, { types: ['./types/kit'] }],
	])('because %s', (_, filesFor, options) => {
		const project = (folder: string, isStrict: boolean): Files =>
			Object.fromEntries(
				Object.entries({ ...filesFor(isStrict), 'tsconfig.json': config(options, { include: ['*.ts'] }) }).map(
					([file, content]) => [`${folder}/${file}`, content],
				),
			)

		return expectSilencedBy(
			{
				...project(one, false),
				...project(two, true),
				[`${one}/box.ts`]: `export type Box = { height?: number } // ← height\nexport const box: Box = { height: 1 }`,
			},
			{
				[`${two}/main.ts`]: `import type { Box } from '../one/box'\nexport const size: {} extends Box ? 1 : IsStrict extends true ? 2 : 1 = 1`,
			},
		)
	})

	test('because a script that loads a module declares the same global', () =>
		expectMarked({
			[`${one}/tsconfig.json`]: config(),
			[`${one}/main.ts`]: pad(`import('./more')\npad('a', 1)`, ' // ← size'),
			[`${one}/more.ts`]: 'export {}',
			[`${two}/tsconfig.json`]: config(),
			[`${two}/main.ts`]: pad(`import('./more')\npad('a')`),
			[`${two}/more.ts`]: 'export {}',
		}))
})

describe('counts uses in projects that share one program', () => {
	const files: Files = {
		'packages/boxes/tsconfig.json': config(),
		'packages/boxes/index.ts': `export const pad = (text: string, size = 2) => text.padEnd(size) // ← size`,
		'packages/web/tsconfig.json': config(),
		'packages/web/main.ts': `import { pad } from '../boxes/index'\npad('a', 1)`,
		'packages/api/tsconfig.json': config(),
		'packages/api/main.ts': `import { pad } from '../boxes/index'\npad('b', 1)`,
	}

	test('and reports what all of them supply', () => expectMarked(files))

	test('and stays silent when one leaves it out', () =>
		expectSilencedBy(files, { 'packages/api/main.ts': `import { pad } from '../boxes/index'\npad('b')` }))

	test('also when a config above them covers the same files', () =>
		expectSilencedBy(
			{ ...files, 'tsconfig.json': config({}, { include: ['packages'] }) },
			{ 'packages/api/main.ts': `import { pad } from '../boxes/index'\npad('b')` },
		))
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
