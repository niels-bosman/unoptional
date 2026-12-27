import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const PAD = 'export const pad = (text: string, size?: number) => text.padEnd(size ?? 2)'
const used = (specifier: string, call: string) => `import { pad } from '${specifier}'\n${call}`
const passes = (specifier: string) => used(specifier, `pad('a', 1)`)
const leavesOut = (specifier: string) => used(specifier, `pad('b')`)

const library = (folder = ''): Files => ({
	[`${folder}src/lib/text/index.ts`]: `${PAD} // ← size`,
	[`${folder}src/one.ts`]: passes('./lib/text'),
})
const configured = (options: object): Files => ({ 'tsconfig.json': config(options) })
const aliased = { baseUrl: 'src', paths: { '@text': ['lib/text'] } }

describe('follows an import that baseUrl leads to', () => {
	test.each<[string, Files]>([
		['without paths', configured({ baseUrl: 'src' })],
		['next to paths', configured(aliased)],
		['next to a "*" in paths', configured({ baseUrl: 'src', paths: { '*': ['made/*'] } })],
		['next to a pattern that also fits', configured({ baseUrl: 'src', paths: { 'lib/*': ['made/*'] } })],
	])('%s', async (_, settings) => {
		const files = { ...settings, 'src/lib/text/index.ts': `${PAD} // ← size`, 'src/one.ts': passes('lib/text') }

		await expectMarked({ ...files, 'src/two.ts': passes('lib/text') })
		await expectSilencedBy(files, { 'src/two.ts': leavesOut('lib/text') })
	})

	test('and looks in a "*" in paths first', () =>
		expectMarked({
			...configured({ baseUrl: 'src', paths: { '*': ['lib/*'] } }),
			...library(),
			'src/text.ts': 'export const pad = (text: string, size?: number) => [text, size]',
			'src/two.ts': passes('text'),
			'src/three.ts': leavesOut('./text'),
		}))

	test('and prefers it over a package with the same name', () =>
		expectMarked({
			...configured({ baseUrl: 'src' }),
			'node_modules/text/index.d.ts': 'export declare const pad: (text: string) => string',
			'src/text.ts': `${PAD} // ← size`,
			'src/one.ts': passes('text'),
		}))

	test('and still finds a package', () =>
		expectSilencedBy(
			{
				...configured({ baseUrl: 'src' }),
				...library(),
				'node_modules/sizes/index.d.ts': 'export declare const size: number',
				'src/one.ts': `import { size } from 'sizes'\n${used('lib/text', `pad('a', size)`)}`,
			},
			{ 'node_modules/sizes/index.d.ts': 'export declare const size: number | undefined' },
		))
})

describe('stays silent when a caller that leaves it out imports it', () => {
	test.each<[string, Files, Files]>([
		['through paths relative to baseUrl', configured(aliased), { 'src/two.ts': leavesOut('@text') }],
		[
			'through a baseUrl that a config in another folder sets',
			{
				'settings/base.json': config({ ...aliased, baseUrl: '../src' }),
				'tsconfig.json': '{ "extends": "./settings/base.json" }',
			},
			{ 'src/two.ts': leavesOut('@text') },
		],
		[
			'through paths of its own and a baseUrl from another folder',
			{
				'settings/base.json': config({ baseUrl: '../src' }),
				'tsconfig.json':
					'{ "extends": "./settings/base.json", "compilerOptions": { "paths": { "@text": ["lib/text"] } } }',
			},
			{ 'src/two.ts': leavesOut('@text') },
		],
	])('%s', (_, settings, twist) => expectSilencedBy({ ...settings, ...library() }, twist))

	test('in a project that another one refers to', () =>
		expectSilencedBy(
			{
				'tsconfig.json': '{ "files": [], "references": [{ "path": "./lib" }, { "path": "./app" }] }',
				'lib/tsconfig.json': config({ ...aliased, composite: true, noEmit: false }),
				...library('lib/'),
				'app/tsconfig.json': config({}, { references: [{ path: '../lib' }] }),
				'app/main.ts': `import '../lib/src/one'`,
			},
			{ 'lib/src/two.ts': leavesOut('@text'), 'app/main.ts': `import '../lib/src/two'` },
		))
})
