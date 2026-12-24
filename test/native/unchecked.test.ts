import { test } from 'bun:test'
import { describeNative } from '../support/native.ts'
import { expectMarked, expectSilencedBy } from '../support/workspace.ts'

const BOX = `type Box = { width: number; height?: number }`
const box = (code: string, mark: string) => ({
	'src/box.ts': `${BOX}${mark}\nexport const good: Box = { width: 1, height: 1 }\n${code}`,
})
const LOAD = `const load = async <T>(url: string): Promise<T> => (await fetch(url)).json()`

describeNative('stays silent about a type that unchecked data fills', () => {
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

describeNative('follows typeof to the type behind a value', () => {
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

describeNative('still reports a type', () => {
	test.each<[string, string]>([
		['when only its keys are asserted', `export const pick = (key: string) => good[key as keyof Box]`],
		[
			'when an empty map starts a property',
			`export class Shop { private boxes: Map<string, Box> = new Map(); add() { this.boxes.set('a', good) } }`,
		],
		['when an empty map starts a variable', `const boxes: Map<string, Box> = new Map()\nboxes.set('a', good)`],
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
