import { describe, expect, test } from 'bun:test'
import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { findingsIn, namesOf } from './support/cli.ts'
import { config, expectMarked, expectSilencedBy, markedIn, withFolder, type Files } from './support/workspace.ts'

const PAD = '(text: string, size?: number) => text.padEnd(size ?? 2)'
const passes = (specifier: string) => `import { pad } from '${specifier}'\npad('a', 1)`
const leavesOut = (specifier: string) => `import { pad } from '${specifier}'\npad('b')`
const refersTo = (...folders: string[]) => ({ references: folders.map(folder => ({ path: `../${folder}` })) })

const paths = { '@/*': ['./src/*'] }
const built = { composite: true, noEmit: false, outDir: 'dist', rootDir: 'src' }
const library: Files = {
	'lib/tsconfig.json': config({ ...built, paths }, { include: ['src'] }),
	'lib/src/lib/text.ts': `export const pad = ${PAD} // ← size`,
	'lib/src/index.ts': `export { pad } from '@/lib/text'`,
	'lib/src/one.ts': passes('@/lib/text'),
}
const app: Files = { 'app/tsconfig.json': config({}, refersTo('lib')), 'app/src/main.ts': 'export {}' }

describe('sees a call through what a referenced project exports', () => {
	test.each<[string, Files, string]>([
		['by name', {}, leavesOut('../../lib/src/index')],
		[
			'under another name',
			{ 'lib/src/index.ts': `export { pad as fill } from '@/lib/text'` },
			`import { fill } from '../../lib/src/index'\nfill('b')`,
		],
		['with export *', { 'lib/src/index.ts': `export * from '@/lib/text'` }, leavesOut('../../lib/src/index')],
		[
			'as a namespace',
			{ 'lib/src/index.ts': `export * as text from '@/lib/text'` },
			`import { text } from '../../lib/src/index'\ntext.pad('b')`,
		],
		[
			'as the default',
			{
				'lib/src/lib/text.ts': `const pad = ${PAD} // ← size\nexport default pad`,
				'lib/src/index.ts': `export { default } from '@/lib/text'`,
				'lib/src/one.ts': `import pad from '@/lib/text'\npad('a', 1)`,
			},
			`import fill from '../../lib/src/index'\nfill('b')`,
		],
		[
			'as a type',
			{
				'lib/src/lib/text.ts': 'export type Box = { size?: number } // ← size',
				'lib/src/index.ts': `export type { Box as Shape } from '@/lib/text'`,
				'lib/src/one.ts': `import type { Box } from '@/lib/text'\nexport const box: Box = { size: 1 }`,
			},
			`import type { Shape } from '../../lib/src/index'\nexport const shape: Shape = {}`,
		],
		[
			'while the paths of the app lead somewhere else',
			{
				'app/tsconfig.json': config({ paths }, refersTo('lib')),
				'app/src/lib/text.ts': 'export const pad = (text: string) => text',
			},
			leavesOut('../../lib/src/index'),
		],
		[
			'through a baseUrl of its own',
			{
				'lib/tsconfig.json': config({ ...built, baseUrl: 'src' }, { include: ['src'] }),
				'lib/src/index.ts': `export { pad } from 'lib/text'`,
				'lib/src/one.ts': passes('lib/text'),
			},
			leavesOut('../../lib/src/index'),
		],
		[
			'when the app would rather read its build output',
			{ 'app/tsconfig.json': config({ disableSourceOfProjectReferenceRedirect: true }, refersTo('lib')) },
			leavesOut('../../lib/src/index'),
		],
		[
			'from its build output, which is not there yet',
			{ 'lib/src/index.ts': `export { pad as fill } from '@/lib/text'` },
			`import { fill } from '../../lib/dist/index'\nfill('b')`,
		],
	])('%s', (_, files, main) => expectSilencedBy({ ...library, ...app, ...files }, { 'app/src/main.ts': main }))

	test('that gets it from a third project', () =>
		expectSilencedBy(
			{
				...library,
				'kit/tsconfig.json': config(
					{ ...built, paths: { '~/*': ['./src/*'] } },
					{ include: ['src'], ...refersTo('lib') },
				),
				'kit/src/more.ts': `export { pad } from '../../lib/src/index'`,
				'kit/src/index.ts': `export { pad } from '~/more'`,
				...app,
				'app/tsconfig.json': config({}, refersTo('kit')),
			},
			{ 'app/src/main.ts': leavesOut('../../kit/src/index') },
		))

	test('also when only a solution refers to the app', () =>
		expectSilencedBy(
			{ ...library, ...app, 'tsconfig.json': '{ "files": [], "references": [{ "path": "app" }] }' },
			{ 'app/src/main.ts': leavesOut('../../lib/src/index') },
		))
})

test('counts what it sees there as a caller', () =>
	expectMarked({ ...library, ...app, 'app/src/main.ts': passes('../../lib/src/index') }))

describe('sees a call through a referenced package of the workspace', () => {
	const manifest = (rest: object) => JSON.stringify({ name: '@shop/lib', private: true, ...rest })
	const foundIn = (files: Files) =>
		withFolder(files, async root => {
			mkdirSync(join(root, 'node_modules/@shop'), { recursive: true })
			symlinkSync(join(root, 'lib'), join(root, 'node_modules/@shop/lib'), 'junction')

			return namesOf(await findingsIn(root))
		})

	test.each<[string, object]>([
		['that points to its source', { exports: './src/index.ts' }],
		['that points to build output, which is not there yet', { exports: './dist/index.js' }],
		['that names its types, which are not there yet', { types: 'dist/index.d.ts' }],
	])('%s', async (_, rest) => {
		const files = {
			...library,
			...app,
			'lib/package.json': manifest(rest),
			'lib/src/index.ts': `export { pad as fill } from '@/lib/text'`,
			'app/src/main.ts': `import { fill } from '@shop/lib'\nfill('a', 1)`,
		}

		expect(await foundIn(files)).toEqual(markedIn(files))
		expect(await foundIn({ ...files, 'app/src/main.ts': `import { fill } from '@shop/lib'\nfill('b')` })).toEqual([])
	})
})

test('lets TypeScript check a project that shares its settings with the one that needs it', () =>
	expectSilencedBy(
		{
			'low/tsconfig.json': config(built, { include: ['src'] }),
			'low/src/box.ts': `export type Box = { size?: number } // ← size\nexport const box: Box = { size: 1 }`,
			'low/src/more.ts': 'export {}',
			'mid/tsconfig.json': config({ ...built, target: 'es2022' }, { include: ['src'], ...refersTo('low') }),
			'mid/src/index.ts': `export type { Box } from '../../low/src/box'`,
			'top/tsconfig.json': config(built, { include: ['src'], ...refersTo('mid') }),
			'top/src/main.ts': `export type { Box } from '../../mid/src/index'`,
		},
		{ 'low/src/more.ts': `import type { Box } from './box'\nexport const isFree: {} extends Box ? 1 : 2 = 1` },
	))

describe('sees a Vue component of a referenced project', () => {
	const vue = { contentMappers: [{ package: '@chatium/vue-ts-mapper-rs', extensions: ['.vue'] }] }
	const uses = (props: string) =>
		`import { Chip } from '../../lib/src/index'\nexport const props: InstanceType<typeof Chip>['$props'] = ${props}`

	test.each<[string, object]>([
		['when both projects read Vue', vue],
		['when only that project reads Vue', {}],
	])('%s', async (_, rest) => {
		const files: Files = {
			'lib/tsconfig.json': config({ ...built, jsx: 'preserve', paths }, { include: ['src'], ...vue }),
			'lib/src/Chip.vue': `<script setup lang="ts">\ndefineProps<{ label?: string }>() // ← label\n</script>\n\n<template>\n\t<i>{{ label }}</i>\n</template>\n`,
			'lib/src/Row.vue': `<script setup lang="ts">\nimport Chip from '@/Chip.vue'\n</script>\n\n<template>\n\t<Chip label="a" />\n</template>\n`,
			'lib/src/index.ts': `export { default as Chip } from '@/Chip.vue'`,
			'app/tsconfig.json': config({ jsx: 'preserve' }, { ...refersTo('lib'), ...rest }),
			'app/src/main.ts': uses(`{ label: 'a' }`),
		}

		await expectSilencedBy(files, { 'app/src/main.ts': uses('{}') })
	})
})
