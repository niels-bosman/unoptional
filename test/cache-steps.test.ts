import { describe, expect, test } from 'bun:test'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { plant } from './support/cache.ts'
import { findingsIn, namesOf } from './support/cli.ts'
import { config, expectSilencedBy, withFolder, type Files } from './support/workspace.ts'

const FOUND = ['src/paint.ts:1 size']

const files: Files = {
	'types.d.ts': 'interface Window { zoom: number }',
	'src/paint.ts': `export const Paint = (size?: number) => size\n`,
	'src/main.ts': `import { Paint } from './paint'\nPaint(1)\n`,
	'src/notes.ts': `import { one } from './one'\nimport { late } from './late'\nimport type { Theme } from 'theme'\n// <Aside />\nexport const notes: [Theme, number] = [late, one]\n`,
	'src/one.tsx': `export * from './two'\n`,
	'src/two.ts': `export const one = 1\n`,
	'src/other.ts': `export const other = 1\n`,
	'node_modules/theme/index.d.ts': 'export type Theme = { color: string }',
}

const foundAfter = (edit: (root: string) => void, others: Files = {}) =>
	withFolder({ ...files, ...others }, async root => {
		const found = () => findingsIn(root).then(namesOf)

		expect(await found()).toEqual(FOUND)
		plant(root, 'Aside', 'Paint')
		edit(root)

		return found()
	})

const write = (file: string, code: string) => (root: string) => {
	writeFileSync(join(root, file), code)
}

describe('uses what it knows about a file after a change of', () => {
	test.each([
		['a file that it does not import', write('src/other.ts', 'export const other = 2\n')],
		['a file that imports it', write('src/main.ts', `import { Paint } from './paint'\nimport './notes'\nPaint(2)\n`)],
		['the list of files', write('src/new.ts', 'export const added = 1\n')],
	])('%s', async (_, edit) => {
		expect(await foundAfter(edit)).toEqual([])
	})
})

describe('looks at a file again after a change of', () => {
	test.each([
		['the file', write('src/notes.ts', `// <Aside />\nexport const notes = 1\n`)],
		['a file that it imports through another', write('src/two.ts', 'export const one = 2\n')],
		['a file that was not there', write('src/late.ts', `export const late = { color: 'red' }\n`)],
		['a file that is gone', (root: string) => rmSync(join(root, 'src/two.ts'))],
		['a type that every file sees', write('types.d.ts', 'interface Window { zoom: string }')],
		['a new type that every file sees', write('src/more.d.ts', 'interface Window { more: string }')],
		['a module that adds a type for every file', write('src/other.ts', 'export {}\ndeclare global { var a: 1 }\n')],
		['a script, whose names every file sees', write('src/other.ts', 'const everywhere = 1\n')],
		['a dependency', write('node_modules/theme/index.d.ts', 'export type Theme = { color: number }')],
		['the libraries', write('tsconfig.json', config({ lib: ['es2020'] }))],
		['the options', write('tsconfig.json', config({ exactOptionalPropertyTypes: true }))],
	])('%s', async (_, edit) => {
		expect(await foundAfter(edit)).toEqual(FOUND)
	})
})

const USES_JAVA_SCRIPT = `import { two } from './two'\nexport function one() { this.size = two }\n`
const USES_TWO = `import { two, type Two } from './two'\n`

const TWO = `import { deep } from './deep'\nexport const two = deep\nexport type Two = typeof deep\nexport default deep\n`

const foundThrough = (one: string, others: Files = {}) =>
	foundAfter(write('src/deep.ts', 'export const deep = 2\n'), {
		'src/one.tsx': `${USES_TWO}${one}`,
		'src/two.ts': TWO,
		'src/deep.ts': 'export const deep = 1\n',
		...others,
	})

describe('a change behind an imported file is seen through', () => {
	test.each([
		['another name', 'export { two as one }'],
		['an export from there', `export { two as one } from './two'`],
		['all exports', `export * as one from './two'`],
		['all exports, imported by one name', `import * as all from './two'\nexport const one = all.two`],
		['a default export', `import first from './two'\nexport const one = first`],
		['a require', `import all = require('./two')\nexport const one = all`],
		['the type of a module', `export type one = typeof import('./two')`],
		['a value', 'export const one = [two]'],
		['a value of a variable with a type', 'export const one: string | number = two'],
		['a result without a type', 'export const one = () => two'],
		['a result that only markup around it hides', 'export const one = () => <>{two}</>'],
		['a parameter', 'export const one = (value: typeof two): number => 1'],
		['a default without a type', 'export const one = (value = two): number => 1'],
		['a call that may never return', 'export const one = () => { two.stop() }'],
		['a call that may never return, before a comma', 'export const one = () => { two(), 1 }'],
		['the end of a switch', `export const one = () => { switch (two) { case 1: throw two } }`],
		['a generator', 'export function* one() { yield two }'],
		['a base class', 'export class one extends two {}'],
		['a field', 'export class one { size = two }'],
		['a field that only the constructor sets', 'export class one { size; constructor() { this.size = two } }'],
		['an enum', 'export enum one { first = two }'],
		['a second declaration', 'export interface one { a: 1 }\nexport interface one extends Two {}'],
		['a property that is added later', 'export const one = () => 1\none.more = two'],
		['a property that a value adds', 'export const one = () => 1\nexport const more = (one.more = two)'],
		['a part of a default export', `import first from './two'\nexport const one = first.size`],
		['a statement that may never return', 'two()\nexport const one = 1'],
		['a function that runs at once', 'export const ran = (() => { two() })()\nexport const one = 1'],
	])('%s', async (_, one) => {
		expect(await foundThrough(one)).toEqual(FOUND)
	})

	test('a type for every file', async () => {
		const other = `${USES_TWO}declare global { var everywhere: Two }`

		expect(await foundThrough('export const one = 1', { 'src/other.ts': other })).toEqual(FOUND)
	})

	test('a type for every file, in a script', async () => {
		const script = `type Everywhere = import('./two').Two`

		expect(await foundThrough('export const one = 1', { 'src/other.ts': script })).toEqual(FOUND)
	})

	test.each([
		['the options', '', { jsx: 'react', jsxFactory: 'two.make' }],
		['a comment', '/** @jsx two */\n', { jsx: 'react' }],
	])('what makes the markup, named in %s', async (_, comment, options) => {
		const one = `${comment}${USES_TWO}export const one = () => <a />`

		expect(await foundThrough('', { 'tsconfig.json': config(options), 'src/one.tsx': one })).toEqual(FOUND)
	})

	test('what makes the markup, named by no code at all', async () => {
		const options = { jsxImportSource: 'made', paths: { 'made/jsx-runtime': ['./src/two.ts'] } }
		const rest = { 'tsconfig.json': config(options), 'src/one.tsx': 'export const one = () => <a />' }

		expect(await foundThrough('', rest)).toEqual(FOUND)
	})

	test('a module without a default, imported as one', async () => {
		const rest = {
			'src/one.tsx': `import old from './old'\nexport const one = old`,
			'src/old.d.ts': `import type { Two } from './two'\nexport const value: Two`,
		}

		expect(await foundThrough('', rest)).toEqual(FOUND)
	})

	test('a function in JavaScript', async () => {
		const rest = { 'src/one.tsx': `export * from './old'`, 'src/old.js': USES_JAVA_SCRIPT }

		expect(await foundThrough('', { 'tsconfig.json': config({ allowJs: true }), ...rest })).toEqual(FOUND)
	})
})

describe('a change behind an imported file is not seen through', () => {
	test.each([
		['a name beside it', 'export const beside = two\nexport const one = 1'],
		['a result with a type', 'export const one = (): number => two'],
		['a default with a type', 'export const one = (value: number = two): number => value'],
		['a function that returns nothing', 'export function one() { two() }'],
		['a function that returns something plain', `export const one = () => { if (two) { return 1 } return 'a' }`],
		['markup', 'export const one = () => <a title={two}>{two}</a>'],
		['a method with a type', 'export class one { size(): number { return two } }'],
		['a constructor that sets typed fields', 'export class one { size: number; constructor() { this.size = two } }'],
	])('%s', async (_, one) => {
		expect(await foundThrough(one)).toEqual([])
	})
})

describe.each(['one', 'two', 'three'])('a change behind a ring of files that starts at %s', start => {
	const file = (name: string, next: string, own: string) =>
		`import type { ${next} } from './${next}'\nimport type { leaf } from './${own}'\nexport interface ${name} { next: ${next}; leaf: leaf }\n`
	const ring = {
		'src/first.ts': `import './${start}'\n`,
		'src/one.tsx': file('one', 'two', 'a'),
		'src/two.ts': file('two', 'three', 'b'),
		'src/three.ts': file('three', 'one', 'c'),
		'src/a.ts': 'export type leaf = 1\n',
		'src/b.ts': 'export type leaf = 1\n',
		'src/c.ts': 'export type leaf = 1\n',
	}

	test.each(['a', 'b', 'c'])('is seen when it is in %s', async leaf => {
		expect(await foundAfter(write(`src/${leaf}.ts`, 'export type leaf = 2\n'), ring)).toEqual(FOUND)
	})
})

test('a dependency that gets another entry, while all its files were known', async () => {
	const theme = {
		'src/first.ts': `import 'theme/index'\nimport 'theme/other'\n`,
		'node_modules/theme/package.json': '{ "name": "theme", "types": "index.d.ts" }',
		'node_modules/theme/other.d.ts': 'export type Theme = { size: number }',
	}
	const edit = write('node_modules/theme/package.json', '{ "name": "theme", "types": "other.d.ts" }')

	expect(await foundAfter(edit, theme)).toEqual(FOUND)
})

test('a value that a function in another file gives, to more than one file', () =>
	expectSilencedBy(
		{
			'src/pad.ts': `export const pad = (size = 1) => size // ← size\n`,
			'src/fill.ts': `export const fill = (width = 2) => width // ← width\n`,
			'src/main.ts': `import { pad } from './pad'\nimport { first } from './first'\npad(first())\n`,
			'src/next.ts': `import { fill } from './fill'\nimport { first } from './first'\nfill(first())\n`,
			'src/first.ts': `import { second } from './second'\nexport const first = (): number => second()\n`,
			'src/second.ts': `import { sizes } from './sizes'\nexport const second = (): number => sizes[0]\n`,
			'src/sizes.ts': `export const sizes: [number] = [1]\n`,
		},
		{ 'src/sizes.ts': `export const sizes: number[] = []\n` },
	))

test.each([
	['what gives the value', { 'src/first.ts': `const sizes: number[] = []\nexport const first = () => sizes[0]\n` }],
	['the type of the callback', { 'src/show.ts': `\nexport type Show = (one: any) => void\n` }],
	[
		'what calls the callback',
		{ 'src/each.ts': `export const each = (show: (one: number) => void) => { show(NaN as any) }\n` },
	],
	[
		'what hands on the callback',
		{ 'src/twice.ts': `export const twice = (show: (one: any) => void) => { show(1) }\n` },
	],
])('a value that goes through a callback, after a change of %s', (_, edit) =>
	expectSilencedBy(
		{
			'src/pad.ts': `export const pad = (size = 1) => size // ← size\n`,
			'src/show.ts': `export type Show = (one: number) => void\n`,
			'src/first.ts': `export const first = () => 1\n`,
			'src/each.ts': `import { first } from './first'\nimport type { Show } from './show'\nexport const each = (show: Show) => { show(first()) }\n`,
			'src/twice.ts': `import { each } from './each'\nimport type { Show } from './show'\nexport const twice = (show: Show) => { each(show) }\n`,
			'src/main.ts': `import { pad } from './pad'\nimport { twice } from './twice'\ntwice(one => { pad(one) })\n`,
		},
		edit,
	),
)

test('a file without a tsconfig that starts to use a function', () =>
	expectSilencedBy(
		{
			'tsconfig.json': config({}, { include: ['src'] }),
			'src/box.ts': `export type Box = {\n\twidth?: number // ← width\n}\n`,
			'src/paint.ts': `import type { Box } from './box'\nexport const paint = (box: Box) => box.width\n`,
			'src/draw.ts': `import { paint } from './paint'\nexport const draw = [paint] as const\n`,
			'src/main.ts': `import { paint } from './paint'\npaint({ width: 1 })\n`,
		},
		{ 'tools/draw.js': `import { draw } from '../src/draw'\ndraw[0](JSON.parse('{}'))\n` },
	))
