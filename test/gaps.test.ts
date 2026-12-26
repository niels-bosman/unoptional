import { describe, expect, test } from 'bun:test'
import { check, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const app = (code: string): Files => ({ 'src/app.tsx': `${code}\nexport {}` })
const library = (types: string): Files => ({
	'node_modules/library/index.d.ts': types,
	'node_modules/library/package.json': '{ "name": "library", "types": "index.d.ts" }',
})

const PAD = 'const pad = (size?: number) => size // ← size\npad(1)'
const BOX = 'type Box = { size?: number } // ← size'
const PICK = 'const pick = (id?: string) => id // ← id'
const VISIT = `${PICK}\ntype Shop = { id: string }\nconst visit = (shop: Shop) => pick(shop.id)\nvisit({ id: 'a' })`

const emitter = (generic: string, type: string, given: string) =>
	`${PICK}\nclass Emitter${generic} { private all: Array<(one: ${type}) => void> = []; on(run: (one: ${type}) => void) { this.all.push(run) } fire(one: ${type}) { this.all.forEach(run => run(one)) } }\nconst changed = new Emitter${given}()\nchanged.on(id => pick(id))\nchanged.fire('a')`

const NEVER_REPORTED: Array<[string, Files, Files]> = [
	['a method of an object', app('const shop = { pad: (size?: number) => size } // ← size\nshop.pad(1)'), app(PAD)],
	[
		'a public method',
		app('class Shop { pad(size?: number) { return size } } // ← size\nnew Shop().pad(1)'),
		app(
			'class Shop { private pad(size?: number) { return size }; one() { return this.pad(1) } } // ← size\nnew Shop().one()',
		),
	],
	[
		'a static method',
		app('class Shop { static pad(size?: number) { return size } } // ← size\nShop.pad(1)'),
		app(
			'class Shop { private static pad(size?: number) { return size }; static one() { return Shop.pad(1) } } // ← size\nShop.one()',
		),
	],
	[
		'a function that a function returns',
		app('const make = () => { const pad = (size?: number) => size; return { pad } } // ← size\nmake().pad(1)'),
		app('const make = () => { const pad = (size?: number) => size; return pad(1) } // ← size\nmake()'),
	],
	[
		'a function called where it is written',
		app('export const size = ((size?: number) => size)(1) // ← size'),
		app(PAD),
	],
	[
		'a property that the constructor sets',
		app('class Shop { size?: number; constructor() { this.size = 1 } } // ← size\nexport const shop = new Shop()'),
		app('class Shop { constructor(readonly size?: number) {} } // ← size\nexport const shop = new Shop(1)'),
	],
	[
		'an object that a callback returns',
		app(`${BOX}\nexport const boxes: Box[] = [1].map(size => ({ size }))`),
		app(`${BOX}\nexport const boxes: Box[] = [1].map((size): Box => ({ size }))`),
	],
	[
		'props of a class component',
		app(
			`import { Component } from 'react'\nclass Chip extends Component<{ size?: number }> { render() { return <i>{this.props.size}</i> } } // ← size\nexport const App = () => <Chip size={2} />`,
		),
		app(
			'const Chip = ({ size }: { size?: number }) => <i>{size}</i> // ← size\nexport const App = () => <Chip size={2} />',
		),
	],
	[
		'an item of a tuple',
		app(`type Pair = [name: string, size?: number] // ← size\nexport const pair: Pair = ['a', 1]`),
		app(`type Pair = { name: string; size?: number } // ← size\nexport const pair: Pair = { name: 'a', size: 1 }`),
	],
	[
		'a field set after the object is made',
		app(`${BOX}\nexport const make = () => { const box: Box = {}; box.size = 1; return box }`),
		app(`${BOX}\nexport const make = () => { const box: Box = { size: 1 }; return box }`),
	],
	[
		'null behind the name of a type',
		app(`type Id = string | null\nconst pick = (id: Id) => id // ← id\npick('a')`),
		app(`const pick = (id: string | null) => id // ← id\npick('a')`),
	],
	[
		'null in a property of a class',
		app('class Shop { size: number | null = 1 } // ← size\nexport const shop = new Shop()'),
		app('type Shop = { size: number | null } // ← size\nexport const shop: Shop = { size: 1 }'),
	],
	[
		'an object given to our own generic function',
		app(`${BOX}\nconst keep = <T,>(item: T): T => item\nexport const box = keep<Box>({ size: 1 })`),
		app(`${BOX}\nconst keep = (item: Box): Box => item\nexport const box = keep({ size: 1 })`),
	],
]

const SILENCED: Array<[string, Files, Files]> = [
	[
		'a cast to the same type somewhere else',
		app(`${VISIT}\nconst one: unknown = { id: 'b' }\nexport const other = one as Shop`),
		app(`${VISIT}\nconst one = { id: 'b' }\nexport const other: Shop = one`),
	],
	[
		'untyped data of the same type somewhere else',
		app(`${VISIT}\nexport const other: Shop = JSON.parse('')`),
		app(`${VISIT}\nexport const other: Shop = { id: 'b' }`),
	],
	[
		'the same name in a JavaScript file',
		{
			'src/shop.ts': VISIT.replace('const visit', 'export const size = 1\nexport const visit'),
			'build.js': `import { size } from './src/shop.ts'\nconst visit = size`,
		},
		{
			'src/shop.ts': VISIT.replace('const visit', 'export const size = 1\nexport const visit'),
			'build.js': `import { size } from './src/shop.ts'\nconst take = size`,
		},
	],
	[
		'undefined in a field with the same name',
		app(`${VISIT.replace('id?: string', `id = 'a'`)}\nexport const other = { id: undefined }`),
		app(`${VISIT.replace('id?: string', `id = 'a'`)}\nexport const other = { name: undefined }`),
	],
	[
		'the params of a page of Next.js',
		{
			'app/[id]/page.tsx': `${PICK}\ntype Props = { params: { id: string } }\nconst Page = ({ params }: Props) => <i>{pick(params.id)}</i>\nexport default Page`,
		},
		{
			'app/[id]/page.tsx': `${PICK}\ntype Props = { params: { id: string } }\nconst Page = ({ params }: Props) => <i>{pick(params.id)}</i>\nexport const App = () => <Page params={{ id: 'a' }} />`,
		},
	],
	[
		'a type given to a generic class of a library',
		{
			...app(`import { Cache } from 'library'\n${VISIT}\nexport const all = new Cache<Shop>()`),
			...library('export class Cache<T> { get(): T | undefined }'),
		},
		{
			...app(`import { Cache } from 'library'\n${VISIT}\nexport const all = new Cache<string>()`),
			...library('export class Cache<T> { get(): T | undefined }'),
		},
	],
	[
		'a client that gets its types from the server',
		{
			...app(
				`import { connect } from 'library'\n${PICK}\nconst server = { load: () => 'a' }\npick(connect<typeof server>().load())`,
			),
			...library('export const connect: <T>() => T'),
		},
		app(`${PICK}\nconst server = { load: () => 'a' }\npick(server.load())`),
	],
	[
		'a guard that filter gets',
		app(
			`${PICK}\nconst all = [Math.random() ? { id: 'a' } : undefined].filter((one): one is { id: string } => !!one)\nall.forEach(one => pick(one.id))`,
		),
		app(
			`${PICK}\nconst all = [Math.random() ? { id: 'a' } : undefined].filter(one => !!one)\nall.forEach(one => pick(one.id))`,
		),
	],
	[
		'a guard that lets a library check',
		{
			...app(
				`import { check } from 'library'\n${PICK}\nconst isText = (one: unknown): one is string => check(one)\ndeclare const one: unknown\nif (isText(one)) pick(one)`,
			),
			...library('export const check: (one: unknown) => boolean'),
		},
		app(
			`${PICK}\nconst isText = (one: unknown): one is string => typeof one === 'string'\ndeclare const one: unknown\nif (isText(one)) pick(one)`,
		),
	],
	[
		'Required of a type that is not always filled',
		app(
			`${PICK}\ntype Tab = { id?: string }\nconst visit = (tab: Required<Tab>) => pick(tab.id)\nvisit({ id: 'a' })\nexport const other: Tab = { id: undefined }`,
		),
		app(`${PICK}\ntype Tab = { id: string }\nconst visit = (tab: Tab) => pick(tab.id)\nvisit({ id: 'a' })`),
	],
	[
		'a map that is made without types',
		app(
			`${PICK}\nconst make = (): Map<string, string> => { const ids = new Map(); ids.set('a', 'b'); return ids }\nmake().forEach(id => pick(id))`,
		),
		app(
			`${PICK}\nconst make = (): Map<string, string> => { const ids = new Map<string, string>(); ids.set('a', 'b'); return ids }\nmake().forEach(id => pick(id))`,
		),
	],
	[
		'a variable set with an object pattern',
		app(`${PICK}\nlet id = 'a'\n;({ id } = { id: 'b' })\npick(id)`),
		app(`${PICK}\nlet id = 'a'\nid = 'b'\npick(id)`),
	],
	[
		'an overload that gives nothing',
		app(
			`${PICK}\ninterface Day { in(zone: string): string }\nclass Moment implements Day { in(zone: string): string; in(): undefined; in(zone?: string) { return zone } }\nconst show = (day: Day) => pick(day.in('a'))\nshow(new Moment())`,
		),
		app(
			`${PICK}\ninterface Day { in(zone: string): string }\nclass Moment implements Day { in(zone: string) { return zone } }\nconst show = (day: Day) => pick(day.in('a'))\nshow(new Moment())`,
		),
	],
	[
		'a value next to one that the caller chooses the type of',
		app(`${PICK}\nconst load = <T,>() => ({ id: 'a', all: [] as T[] })\npick(load<number>().id)`),
		app(`${PICK}\nconst load = () => ({ id: 'a', all: [] as number[] })\npick(load().id)`),
	],
	[
		'untyped data next to it in a pair',
		app(
			`${PICK}\nconst ids = ['a'].map((id): [string, unknown] => [id, JSON.parse('')])\nids.forEach(([id]) => pick(id))`,
		),
		app(`${PICK}\nconst ids = ['a'].map((id): [string, unknown] => [id, 1])\nids.forEach(([id]) => pick(id))`),
	],
	[
		'a variable of the file that a function sets first',
		app(`${PICK}\nlet id: string\nconst start = () => { id = 'a'; pick(id) }\nstart()`),
		app(`${PICK}\nconst start = () => { let id: string; id = 'a'; pick(id) }\nstart()`),
	],
	['a generic event emitter of our own', app(emitter('<T>', 'T', '<string>')), app(emitter('', 'string', ''))],
]

describe('does not find yet', () => {
	test.failing.each(NEVER_REPORTED)('%s', (_, missed) => expectMarked(missed))
})

describe('stays silent without need because of', () => {
	test.failing.each(SILENCED)('%s', (_, missed) => expectMarked(missed))
})

describe('reports the same code without', () => {
	test.each([...NEVER_REPORTED, ...SILENCED])('%s', (_, __, found) => expectMarked(found))
})

describe('still reports by mistake', () => {
	test.failing('a value of a package that another function expects to be missing', async () => {
		const { findings } = await check({
			...library('export declare const page: { url: string }'),
			...app(
				`import { page } from 'library'\nconst hostOf = (url?: string) => url?.split('/')[2]\nconst open = (url?: string) => hostOf(url)\nopen(page.url)\nhostOf()`,
			),
		})

		expect(findings).toMatchObject([{ name: 'url', status: 'warning' }])
	})

	const BOXES = `${PICK}\ntype Shop = { id: string }\nconst visit = (shop: Shop) => pick(shop.id)\ntype Box = { id: string; size: number }`

	test.failing('a field from any, in an object that goes in under another type', () => {
		const show = (id: string) => app(`${BOXES}\nconst box: Box = { id: ${id}, size: 1 }\nvisit(box)`)

		return expectSilencedBy(show(`'a'`), show(`JSON.parse('')`))
	})

	test.failing('untyped data that goes in under a third type', () => {
		const show = (bags: string) =>
			app(
				`${BOXES}\ntype Bag = { id: string; size: number; age: number }\nconst step = (box: Box) => visit(box)\nconst bags: Bag[] = ${bags}\nbags.forEach(bag => step(bag))`,
			)

		return expectSilencedBy(show(`[{ id: 'a', size: 1, age: 1 }]`), show(`JSON.parse('')`))
	})
})
