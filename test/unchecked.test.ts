import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const BOX = `type Box = { width: number; height?: number }`
const box = (code: string, mark: string) => ({
	'src/box.ts': `${BOX}${mark}\nexport const good: Box = { width: 1, height: 1 }\n${code}`,
})
const LOAD = `const load = async <T>(url: string): Promise<T> => (await fetch(url)).json()`

describe('stays silent about a type that unchecked data fills', () => {
	test.each<[string, string]>([
		['a property of a class', `declare const loose: any\nexport class Shop { box: Box = loose }`],
		[
			'a value that a generator yields',
			`declare const loose: any\nexport function* all(): Generator<Box> { yield loose }`,
		],
		[
			'a value assigned with ??=',
			`declare const loose: any\nexport const run = (item: Box | null) => { item ??= loose; return item }`,
		],
		['a fallback next to parsed text', `export const read = (text: string): Box => JSON.parse(text) || good`],
		['a branch with parsed text', `export const read = (text: string): Box => text ? JSON.parse(text) : good`],
		[
			'a spread of parsed text',
			`export const read = (text: string): Box => ({ width: 1, height: 1, ...JSON.parse(text) })`,
		],
		['a generic that the caller chooses', `${LOAD}\nexport const run = () => load<Box>('/box')`],
		['a generic that the result type chooses', `${LOAD}\nexport const run = (): Promise<Box> => load('/box')`],
		[
			'a generic that the variable chooses',
			`${LOAD}\nexport const run = async () => { const item: Box = await load('/box'); return item }`,
		],
		[
			'a generic class',
			`class Api<T> { async get(url: string): Promise<T> { return (await fetch(url)).json() } }\nexport const api = new Api<Box>()`,
		],
		[
			'a base class with a generic',
			`class Api<T> { async get(url: string): Promise<T> { return (await fetch(url)).json() } }\nexport class Boxes extends Api<Box> {}`,
		],
		[
			'a function that takes any as a callback',
			`declare const bus: { on: (use: (item: any) => void) => void }\nconst show = (item: Box) => item.height\nbus.on(show)`,
		],
		[
			'a function that gives never to a callback',
			`declare const visit: (use: (item: never) => void) => void\nvisit((item: Box) => item.height)`,
		],
		[
			'a function with a generic that only its callback names',
			`declare const on: <T>(name: string, use: (item: T) => void) => void\non('box', (item: Box) => item.height)`,
		],
		[
			'a function with a generic that only its callback names, given a function by name',
			`declare const on: <T>(use: (item: T) => void) => Promise<void>\nconst show = (item: Box) => item.height\nvoid on(show)`,
		],
		[
			'a function that returns any, given to one that uses it',
			`const parse = (text: string) => JSON.parse(text)\nconst show = (read: (text: string) => Box) => read('').height\nshow(parse)`,
		],
		[
			'a function that returns a promise of any',
			`const get = async (url: string) => (await fetch(url)).json()\nexport const api: { get: (url: string) => Promise<Box> } = { get }`,
		],
		[
			'a method that returns any for an interface',
			`interface Api { get(text: string): Box }\nclass Parser implements Api { get(text: string) { return JSON.parse(text) } }\nexport const api: Api = new Parser()`,
		],
		[
			'destructured any',
			`declare const loose: any\nexport const run = () => { let item: Box; ({ item } = loose); return item }`,
		],
		[
			'a loop over any',
			`declare const loose: any\nexport const run = () => { let item: Box; for (item of loose) return item }`,
		],
		[
			'Object.assign of any',
			`export class Shop { box = good; load(text: string) { Object.assign(this, JSON.parse(text)) } }`,
		],
		[
			'an assertion function',
			`function assertBox(value: unknown): asserts value is Box { if (!value) throw value }\nexport const run = (value: unknown) => { assertBox(value); return value.height }`,
		],
		[
			'a part of another type',
			`type Shop = { box: Box }\nexport const read = (value: unknown) => value as Shop['box']`,
		],
	])('%s', (_, code) => expectSilencedBy(box('', ' // ← height'), box(code, '')))

	test('a setter from useState', () => {
		const source = (rest: string, mark: string) => ({
			'src/shop.ts': `import { useState } from 'react'\n${BOX}${mark}\nexport const good: Box = { width: 1, height: 1 }\nexport const useBox = () => {\nconst [item, setItem] = useState<Box>(good)\n${rest}\nreturn item\n}`,
		})

		return expectSilencedBy(
			source(`setItem(good)`, ' // ← height'),
			source(`void fetch('/box').then(answer => answer.json()).then(setItem)`, ''),
		)
	})
})

describe('follows typeof to the type behind a value', () => {
	const plain = {
		'src/shop.ts': `const shop: { size?: number } = { size: 1 } // ← size\nexport const size = shop.size`,
	}

	test.each<[string, string]>([
		['a cast', `export const read = (text: string) => JSON.parse(text) as typeof shop`],
		['a return type', `export const read = (text: string): typeof shop => JSON.parse(text)`],
		[
			'a generic argument',
			`declare const get: <T>(key: string) => T\nexport const read = () => get<typeof shop>('shop')`,
		],
	])('in %s, and stays silent', (_, use) =>
		expectSilencedBy(plain, {
			'src/shop.ts': `const shop: { size?: number } = { size: 1 }\nexport const size = shop.size\n${use}`,
		}),
	)

	test.each<[string, string, string]>([
		[
			'ReturnType',
			`const make = (): { size?: number } => ({ size: 1 })`,
			`make()\nexport const read = (text: string) => JSON.parse(text) as ReturnType<typeof make>`,
		],
		[
			'Parameters',
			`const make = (shop: { size?: number }) => shop.size`,
			`make({ size: 1 })\nexport const read = (text: string) => JSON.parse(text) as Parameters<typeof make>[0]`,
		],
	])('through %s, and stays silent', (_, make, use) =>
		expectSilencedBy(
			{ 'src/shop.ts': `${make} // ← size\n${use.split('\n')[0]}\nexport {}` },
			{ 'src/shop.ts': `${make}\n${use}` },
		),
	)

	test('but keyof only names the keys', () =>
		expectMarked({
			'src/shop.ts': `const shops: Record<'north' | 'south', { size?: number }> = { north: { size: 1 }, south: { size: 2 } } // ← size\nexport const sizeOf = (name: string) => shops[name as keyof typeof shops].size`,
		}))

	test('but one prop of a component says nothing about the others', () =>
		expectMarked({
			'src/shop.tsx': `import type { ComponentProps } from 'react'\ntype Props = { sizes: string[]; label?: string } // ← label\nconst Picker = ({ sizes, label }: Props) => <i title={label}>{sizes}</i>\nexport const sizes = JSON.parse('[]') as ComponentProps<typeof Picker>['sizes']\nexport const App = () => <Picker sizes={sizes} label="a" />`,
		}))

	test('but the type next to it stays trusted', () =>
		expectMarked({
			'src/shop.ts': `type Box = { height?: number } // ← height\nconst names = { box: 'a' }\nexport const boxes: Record<keyof typeof names, Box> = { box: { height: 1 } }`,
		}))
})

describe('trusts the types of a query that brings its own function', () => {
	const LOAD = `const load = async () => good`
	const query = (options: string, load: string, mark = '') => ({
		'src/box.ts': `declare const useQuery: <T = unknown>(options: { queryKey: string[]; queryFn?: () => Promise<T> }) => T\n${BOX}${mark}\nconst good: Box = { width: 1, height: 1 }\n${load}\nexport const useBox = () => useQuery<Box>({ queryKey: ['box'], ${options} })`,
	})
	const checked = query('queryFn: load', LOAD, ' // ← height')

	test('and reports a field in it', () => expectMarked(checked))

	test.each<[string, Files]>([
		['without a function', query('', LOAD)],
		['with a function that returns any', query('queryFn: load', `const load = async () => (await fetch('/')).json()`)],
	])('but stays silent %s', (_, files) => expectSilencedBy(checked, files))
})

describe('still reports a type', () => {
	test.each<[string, string]>([
		[
			'when a method that returns something else gives any',
			`interface Api { get(text: string): unknown; box: Box }\nclass Parser implements Api { box = good; get(text: string) { return JSON.parse(text) } }\nexport const api: Api = new Parser()`,
		],
		['when only its keys are asserted', `export const pick = (key: string) => good[key as keyof Box]`],
		[
			'when an empty map starts a property',
			`export class Shop { private boxes: Map<string, Box> = new Map(); add() { this.boxes.set('a', good) } }`,
		],
		['when an empty map starts a variable', `const boxes: Map<string, Box> = new Map()\nboxes.set('a', good)`],
		[
			'when a list next to the callback has the same generic',
			`declare const each: <T>(items: T[], use: (item: T) => void) => void\neach([good], (item: Box) => item.height)`,
		],
		[
			'when the result takes what the callback takes',
			`declare const later: <T>(use: (item: T) => void) => (item: T) => void\nconst show = later((item: Box) => item.height)\nshow(good)`,
		],
		['when an empty set starts a variable', `const boxes: Set<Box> = new Set()\nboxes.add(good)`],
		[
			'when a generic only holds it',
			`const boxes = new Map<string, Box>([['a', { width: 1, height: 2 }]])\nexport const count = boxes.size`,
		],
		['when satisfies checks it', `export const boxes = { a: { width: 1, height: 2 } } satisfies Record<string, Box>`],
		[
			'when a ref holds it',
			`import { useRef } from 'react'\nexport const useBox = () => { const item = useRef<Box>(null); item.current = { width: 1, height: 2 }; return item.current }`,
		],
		[
			'when a context holds it',
			`import { createContext } from 'react'\nexport const Boxes = createContext<Box>({ width: 1, height: 2 })`,
		],
	])('%s', (_, code) => {
		const [imports, rest] = code.startsWith('import')
			? [code.split('\n')[0], code.split('\n').slice(1).join('\n')]
			: ['', code]

		return expectMarked({
			'src/box.ts': `${imports}\n${BOX} // ← height\nexport const good: Box = { width: 1, height: 1 }\n${rest}`,
		})
	})
})

describe('stays silent about a type of values that go to code that does not check them', () => {
	const send = (value: string, mark: string) => ({
		'src/send.ts': `type Args = { id?: string }${mark}\ndeclare const send: (...given: unknown[]) => void\nexport const args: Args = { id: 'a' }\nsend(${value})`,
	})

	test('through satisfies', () => expectSilencedBy(send('args', ' // ← id'), send(`{ id: 'a' } satisfies Args`, '')))
})

test('stays silent about the constructor of a class that makes itself again', () => {
	const retry = (base: string, mark: string) => ({
		'src/retry.ts': `declare class Task<T> { constructor(run: (done: (value: T) => void) => void) }\nexport class Retry<T> extends ${base}<T> {\nconstructor(run: (done: (value: T) => void) => void, readonly times = 3) { super(done => run(done)) }${mark}\n}\nnew Retry<number>(done => done(1), 5)`,
	})

	return expectSilencedBy(retry('Task', ' // ← times'), retry('Promise', ''))
})
