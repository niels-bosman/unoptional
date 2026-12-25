import { describe, expect, test } from 'bun:test'
import { check, config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const inApp = (source: string) => ({ 'src/app.tsx': `${source}\nexport {}` })

describe('reports a null or undefined that nobody passes', () => {
	test.each<[string, string]>([
		['null in a parameter', `const pick = (id: string | null) => id // ← id\npick('a')`],
		['undefined in a parameter', `const pick = (id: string | undefined) => id // ← id\npick('a')`],
		['null in front', `const pick = (id: null | string) => id // ← id\npick('a')`],
		['both at once', `const pick = (id: string | null | undefined) => id // ← id, id\npick('a')`],
		['null when undefined is passed', `const pick = (id: string | null | undefined) => id // ← id\npick(undefined)`],
		['null next to a needless ?', `const pick = (id?: string | null) => id // ← id, id\npick('a')`],
		['null next to a ? that is needed', `const pick = (id?: string | null) => id // ← id\npick('a')\npick()`],
		[
			'null next to a default that is needed',
			`const pick = (id: string | null = 'a') => id // ← id\npick('b')\npick()`,
		],
		['a function with braces', `function pick(id: number | null) { return id } // ← id\npick(1)`],
		['a constructor', `class Lamp { constructor(readonly watts: number | null) {} } // ← watts\nnew Lamp(40)`],
		[
			'a private method',
			`class Lamp { #dim(level: number | null) { return level }; on() { return this.#dim(3) } } // ← level\nnew Lamp().on()`,
		],
		['a field', `type Box = { size: number | null } // ← size\nexport const box: Box = { size: 1 }`],
		[
			'a field of an interface',
			`interface Box { size: number | undefined } // ← size\nexport const box: Box = { size: 1 }`,
		],
		[
			'an optional field',
			`type Box = { size?: number | null } // ← size\nexport const boxes: Box[] = [{ size: 1 }, {}]`,
		],
		[
			'a field that is copied',
			`type Box = { size: number | null; id: string } // ← size\nconst box: Box = { size: 1, id: 'a' }\nexport const next: Box = { ...box, id: 'b' }`,
		],
		[
			'a prop',
			`const Chip = ({ label }: { label: string | null }) => <i>{label}</i> // ← label\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a prop in a spread',
			`type Props = { label: string | null } // ← label\nconst Chip = ({ label }: Props) => <i>{label}</i>\nconst props = { label: 'a' }\nexport const App = () => <Chip {...props} />`,
		],
		[
			'a value that is checked for null first',
			`const pick = (id: string | null) => id // ← id\nexport const run = (id: string | null) => { if (id !== null) pick(id) }\nrun(null)`,
		],
		[
			'a value with a fallback for null',
			`const pick = (id: string | null) => id // ← id\nexport const run = (id: string | null) => pick(id ?? 'a')\nrun(null)`,
		],
		[
			'a value that may be undefined',
			`const pick = (id?: string | null) => id // ← id\nexport const run = (id?: string) => pick(id)\nrun()`,
		],
		[
			'a recursive call that passes its own value',
			`const pick = (id: string | null, depth: number): unknown => depth > 0 ? pick(id, 0) : id // ← id\npick('a', 1)`,
		],
	])('%s', (_, source) => expectMarked(inApp(source)))

	test('in a component of Vue', () =>
		expectMarked({
			'tsconfig.json': config(
				{ jsx: 'preserve' },
				{ contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }], include: ['src'] },
			),
			'src/Chip.vue': `<script setup lang="ts">\ndefineProps<{ label: string | null }>() // ← label\n</script>\n<template><i>{{ label }}</i></template>\n`,
			'src/App.vue': `<script setup lang="ts">\nimport Chip from './Chip.vue'\n</script>\n<template><Chip label="a" /></template>\n`,
		}))

	test('and says so', async () => {
		const { findings } = await check(inApp(`const pick = (id: string | null) => id\npick('a')`))

		expect(findings).toMatchObject([
			{
				advice: 'remove `| null`',
				kind: 'parameter',
				name: 'id',
				neverPassed: 'null',
				owner: 'pick',
				status: 'fixable',
			},
		])
	})
})

describe('stays silent about null in a parameter', () => {
	const files = {
		'src/pick.ts': `export const pick = (id: string | null, name?: string) => [id, name] // ← id`,
		'src/main.ts': `import { pick } from './pick'\npick('a', 'b')\npick('a')`,
	}
	const after = (code: string) => ({ 'src/more.ts': `import { pick } from './pick'\n${code}` })

	test.each<[string, Files]>([
		['that one caller passes', after(`pick(null)`)],
		['that one caller passes in a branch', after(`export const run = (on: boolean) => pick(on ? 'a' : null)`)],
		['that may be in a value', after(`export const run = (id: string | null) => pick(id)`)],
		['that a library gives', after(`pick(new URLSearchParams('').get('id'))`)],
		['that can come from a generic', after(`export const run = <T extends string | null>(id: T) => pick(id)`)],
		['when a caller passes unknown data', after(`declare const loose: unknown\npick(loose as string)`)],
		['when a caller spreads its arguments', after(`const all: [string | null] = ['a']\npick(...all)`)],
		['that a test passes', { 'src/pick.test.ts': `import { pick } from './pick'\npick(null)` }],
		['of a function that is passed on', after(`export const all = ['a', null].map(id => id).map(pick)`)],
		[
			'of a function in a published package',
			{ 'package.json': `{ "name": "tools" }`, 'src/index.ts': `export * from './pick'` },
		],
		[
			'of a function that another file may call',
			{ 'scripts/run.mjs': `import { pick } from '../src/pick'\npick(null)` },
		],
		[
			'that a comment shows',
			{ 'src/pick.ts': `/** @example pick(null) */\n${files['src/pick.ts'].replace(' // ← id', '')}` },
		],
		[
			'that the function itself sets',
			{ 'src/pick.ts': `export const pick = (id: string | null, name?: string) => { if (name) id = null; return id }` },
		],
		[
			'that a recursive call passes',
			{ 'src/pick.ts': `export const pick = (id: string | null, name?: string): unknown => name ? pick(null) : id` },
		],
		[
			'of a function with overloads',
			{
				'src/pick.ts': `export function pick(id: string, name?: string): string\nexport function pick(id: null): null\nexport function pick(id: string | null, name?: string) { return name ? id : null }`,
			},
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))
})

describe('stays silent about null in a field', () => {
	const files = {
		'src/box.ts': `export type Box = { size: number | null; id: string } // ← size\nexport const show = (box: Box) => box.size`,
		'src/main.ts': `import { show } from './box'\nshow({ size: 1, id: 'a' })`,
	}
	const after = (code: string) => ({ 'src/more.ts': `import { show, type Box } from './box'\n${code}` })

	test.each<[string, Files]>([
		['that one object sets', after(`show({ size: null, id: 'b' })`)],
		['that is set later', after(`export const clear = (box: Box) => { box.size = null }`)],
		[
			'that may be set later',
			after(`declare const loose: any\nexport const fill = (box: Box) => { box.size = loose }`),
		],
		['that a spread brings', after(`declare const rest: { size: number | null }\nshow({ id: 'b', ...rest })`)],
		[
			'that one part of a spread brings',
			after(`declare const rest: { size: null } | { name: string }\nshow({ size: 1, id: 'b', ...rest })`),
		],
		['that a spread of any brings', after(`declare const rest: any\nshow({ size: 1, id: 'b', ...rest })`)],
		[
			'that a spread of a generic brings',
			after(`export const run = <T extends object>(rest: T) => show({ size: 1, id: 'b', ...rest })`),
		],
		[
			'that a key without a name sets',
			after(`export const run = (box: Box, key: string, value: number | null): Box => ({ ...box, [key]: value })`),
		],
		[
			'that Object.assign brings',
			after(`export const run = (box: Box, rest: { size: number | null }) => Object.assign(box, rest)`),
		],
		['that parsed text fills', after(`export const read = (text: string): Box => JSON.parse(text)`)],
		[
			'that comes in under another type',
			after(`declare const other: { size: number | null; id: string }\nshow(other)`),
		],
		['that a test sets', { 'src/box.test.ts': `import { show } from './box'\nshow({ size: null, id: 'b' })` }],
		[
			'that a test sets in a cast',
			{ 'src/box.test.ts': `import { show, type Box } from './box'\nshow({ size: null } as Box)` },
		],
		[
			'that a test fills with any',
			{ 'src/box.test.ts': `import { show, type Box } from './box'\ndeclare const loose: any\nshow(loose as Box)` },
		],
		[
			'that a switch handles',
			after(`export const run = (box: Box) => { switch (box.size) { case null: return 1; default: return 2 } }`),
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))
})

describe('stays silent about null in a prop', () => {
	const files = {
		'src/chip.tsx': `export const Chip = ({ label }: { label?: string | null }) => <i>{label}</i> // ← label`,
		'src/app.tsx': `import { Chip } from './chip'\nexport const App = () => <><Chip label="a" /><Chip /></>`,
	}
	const after = (code: string) => ({ 'src/more.tsx': `import { Chip } from './chip'\n${code}` })

	test.each<[string, Files]>([
		['that one parent passes', after(`export const More = () => <Chip label={null} />`)],
		[
			'that a spread brings',
			after(`export const More = (props: { label: string | null }) => <Chip label="a" {...props} />`),
		],
		[
			'that an earlier spread brings',
			after(
				`export const More = (first: { label: string | null }, last: { label?: string }) => <Chip {...first} {...last} />`,
			),
		],
		['that a spread of any brings', after(`export const More = (props: any) => <Chip label="a" {...props} />`)],
		['that the defaults of the component bring', after(`Chip.defaultProps = { label: null }`)],
		[
			'that the merged defaults of the component bring',
			after(`Object.assign(Chip, { defaultProps: { label: null } })`),
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))
})

describe('stays silent about undefined', () => {
	const files = {
		'src/pick.ts': `export const pick = (id: string | undefined) => id // ← id`,
		'src/main.ts': `import { pick } from './pick'\npick('a')`,
	}
	const after = (code: string) => ({ 'src/more.ts': `import { pick } from './pick'\n${code}` })

	test.each<[string, Files]>([
		['that one caller passes', after(`pick(undefined)`)],
		['that may be in a value', after(`const ids = ['a']\npick(ids[0])`)],
		['that a test passes', { 'src/pick.test.ts': `import { pick } from './pick'\npick(undefined)` }],
		[
			'next to a ?, which allows it already',
			{
				'src/pick.ts': `export const pick = (id?: string | undefined) => id`,
				'src/more.ts': `import { pick } from './pick'\npick()`,
			},
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))
})

test('stays silent about a type that is nothing but empty, or empty further inside', () =>
	expectMarked(
		inApp(
			`const pick = (id: null | undefined, ids: Array<string | null>, run: () => string | null) => [id, ids, run]\npick(null, ['a'], () => 'a')`,
		),
	))
