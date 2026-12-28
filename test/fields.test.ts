import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

describe('reports a field that every object sets', () => {
	test.each<[string, string]>([
		[
			'an interface',
			`interface Box { width: number; height?: number } // ← height\nexport const area = (box: Box) => box.height\narea({ width: 1, height: 2 })`,
		],
		[
			'a type alias',
			`type Box = { width: number; height?: number } // ← height\nexport const area = (box: Box) => box.height\narea({ width: 1, height: 2 })`,
		],
		[
			'an inline type',
			`export const area = (box: { width: number; height?: number }) => box.height // ← height\narea({ width: 1, height: 2 })`,
		],
		[
			'a destructured inline type',
			`export const area = ({ height = 1 }: { width: number; height?: number }) => height // ← height\narea({ width: 1, height: 2 })`,
		],
		[
			'a nested type',
			`type Box = { size: { height?: number } } // ← height\nexport const area = (box: Box) => box.size.height\narea({ size: { height: 2 } })`,
		],
		[
			'a type inside a list',
			`type Box = { height?: number } // ← height\nexport const area = (boxes: Box[]) => boxes.length\narea([{ height: 2 }, { height: 3 }])`,
		],
		['an annotated variable', `type Box = { height?: number } // ← height\nexport const box: Box = { height: 2 }`],
		['a return value', `type Box = { height?: number } // ← height\nexport const make = (): Box => ({ height: 2 })`],
		[
			'an async return value',
			`type Box = { height?: number } // ← height\nexport const make = async (): Promise<Box> => ({ height: 2 })`,
		],
		[
			'a shorthand property',
			`type Box = { height?: number } // ← height\nconst height = 2\nexport const box: Box = { height }`,
		],
		[
			'a spread that has the property',
			`type Box = { width: number; height?: number } // ← height\nconst base = { height: 2 }\nexport const box: Box = { ...base, width: 1 }`,
		],
		[
			'an extended interface',
			`interface Box { height?: number } // ← height\ninterface Crate extends Box { width: number }\nexport const crate: Crate = { width: 1, height: 2 }`,
		],
		[
			'an intersection',
			`type Box = { height?: number } // ← height\nexport const box: Box & { width: number } = { width: 1, height: 2 }`,
		],
		[
			'a constructor argument',
			`type Box = { height?: number } // ← height\nclass Shelf { constructor(readonly box: Box) {} }\nnew Shelf({ height: 1 })`,
		],
		['a satisfies check', `type Box = { height?: number } // ← height\nexport const box = { height: 2 } satisfies Box`],
		[
			'a typed callback',
			`type Box = { height?: number } // ← height\nexport const each = (boxes: Box[]) => boxes.map((box: Box) => box.height)\neach([{ height: 1 }])`,
		],
		[
			'a named callback',
			`type Box = { height?: number } // ← height\nconst heightOf = (box: Box) => box.height\nexport const each = (boxes: Box[]) => boxes.map(heightOf)\neach([{ height: 1 }])`,
		],
		[
			'an empty list with a type',
			`type Box = { height?: number } // ← height\nconst boxes = [] as Box[]\nboxes.push({ height: 1 })`,
		],
		[
			'a value from checked JSON',
			`type Box = { height?: number } // ← height\nconst parse = (value: unknown): number => Number(value)\nexport const box: Box = { height: parse(JSON.parse('1')) }`,
		],
		[
			'an update that leaves it out',
			`type Box = { height?: number } // ← height\nexport const box: Box = { height: 1 }\nexport const change: Partial<Box> = {}`,
		],
		[
			'a conditional spread next to it',
			`type Box = { width?: number; height?: number } // ← height\nexport const make = (wide: boolean): Box => ({ ...(wide && { width: 1 }), height: 2 })`,
		],
		[
			'a method taken from an object',
			`type Box = { height?: number } // ← height\nconst createShelf = () => ({ add: (box: Box) => box.height })\nconst { add } = createShelf()\nadd({ height: 1 })`,
		],
		[
			'one field of two',
			`type Box = { width?: number; height?: number } // ← height\nexport const boxes: Box[] = [{ width: 1, height: 1 }, { height: 2 }]`,
		],
	])('%s', (_, source) => expectMarked({ 'src/main.ts': source.includes('export') ? source : `${source}\nexport {}` }))
})

describe('stays silent about a field', () => {
	const type = `export type Box = { width: number; height?: number } // ← height`
	const files: Files = {
		'src/box.ts': type,
		'src/main.ts': `import type { Box } from './box'\nexport const area = (box: Box) => box.height\narea({ width: 1, height: 2 })`,
	}
	const more = (code: string): Files => ({ 'src/more.ts': `import type { Box } from './box'\n${code}` })

	test.each<[string, Files]>([
		['that one object leaves out', more(`export const box: Box = { width: 1 }`)],
		['that an object with a type error leaves out', more(`export const box: Box = { width: 1, depth: 1 }`)],
		['that one object sets to undefined', more(`export const box: Box = { width: 1, height: undefined }`)],
		['that may be undefined', more(`export const make = (height?: number): Box => ({ width: 1, height })`)],
		['that is asserted with !', more(`export const make = (height?: number): Box => ({ width: 1, height: height! })`)],
		['that comes from any', more(`declare const loose: any\nexport const box: Box = { width: 1, height: loose }`)],
		['that an untyped object leaves out', more(`const plain = { width: 1 }\nexport const box: Box = plain`)],
		['that a spread leaves out', more(`const base = { width: 1 }\nexport const box: Box = { ...base }`)],
		[
			'that a spread may leave out',
			more(`const base: { width: number; height?: number } = { width: 1 }\nexport const box: Box = { ...base }`),
		],
		['that is assigned undefined later', more(`export const clear = (box: Box) => { box.height = undefined }`)],
		['that is deleted later', more(`export const clear = (box: Box) => { delete box.height }`)],
		[
			'that a conditional spread may leave out',
			more(`export const make = (tall: boolean): Box => ({ width: 1, ...(tall && { height: 1 }) })`),
		],
		['that an array index supplies', more(`const list = [1]\nexport const box: Box = { width: 1, height: list[0] }`)],
		[
			'when a test leaves it out',
			{ 'src/box.test.ts': `import type { Box } from './box'\nexport const box: Box = { width: 1 }` },
		],
		['when the object is parsed JSON', more(`export const load = (text: string): Box => JSON.parse(text)`)],
		['when a list of objects is parsed JSON', more(`export const load = (text: string): Box[] => JSON.parse(text)`)],
		[
			'when the object is a promise of any',
			more(`export const load = (response: { json(): Promise<any> }): Promise<Box> => response.json()`),
		],
		[
			'when any is passed as an argument',
			{ 'src/more.ts': `import { area } from './main'\ndeclare const loose: any\narea(loose)` },
		],
		[
			'when any hides in a nested object',
			more(`type Shelf = { box: Box }\ndeclare const loose: { box: any }\nexport const shelf: Shelf = loose`),
		],
		[
			'when any hides in a type that also occurs deep inside another one',
			more(
				`type Shelf = { box: Box }\ntype Loose = { shelf: { box: any } }\ndeclare const deep: { a: { b: { c: Loose } } }\ndeclare const loose: Loose\nexport const first: { a: { b: { c: { shelf: Shelf } } } } = deep\nexport const second: { shelf: Shelf } = loose`,
			),
		],
		[
			'when any hides in an inferred variable',
			more(
				`type Shelf = { box: Box }\nconst loose = { box: JSON.parse('{}') }\nconst keep = (shelf: Shelf) => shelf\nkeep(loose)`,
			),
		],
		[
			'when any is assigned to a property',
			more(`export const put = (shelf: { box: Box }, text: string) => { shelf.box = JSON.parse(text) }`),
		],
		['when any is added to a list', more(`declare const loose: any\nexport const boxes: Box[] = [loose]`)],
		['when a value is asserted to be the type', more(`declare const loose: unknown\nexport const box = loose as Box`)],
		['when an object is asserted to be the type', more(`export const box = { width: 1 } as Box`)],
		[
			'when a value is asserted through another type',
			more(`type Shelf = { boxes: Box[] }\ndeclare const loose: unknown\nexport const shelf = loose as Shelf`),
		],
		[
			'when a function takes the type as an argument',
			more(`declare const load: <T>() => T\nexport const box = load<Box>()`),
		],
		[
			'when a library type delivers it',
			more(`export const listen = (handle: (event: CustomEvent<Box>) => void) => handle`),
		],
		['when a type guard claims it', more(`export const isBox = (value: unknown): value is Box => value !== null`)],
		['when a type parameter defaults to it', more(`export const load = <T = Box>(): T => { throw new Error() }`)],
		['when it is declared from outside', more(`declare const box: Box\nexport const height = box.height`)],
		['when a declared function returns it', more(`declare function load(): Box\nexport const box = load()`)],
		['when a global declares it', more(`declare global { interface Window { box: Box } }`)],
		['when a field is filled in from outside', more(`export class Shelf { box!: Box }`)],
		[
			'when it is a base of another trusted type that is parsed',
			more(
				`interface Crate extends Box { lid: boolean }\nexport const load = (text: string): Crate => JSON.parse(text)`,
			),
		],
		['when a function that takes it is never called', more(`export const handler = (box: Box) => box`)],
		['when a default export takes it', more(`export default (box: Box) => box`)],
		[
			'when a callback takes it from any',
			more(
				`declare const bus: { on(name: string, handle: (...values: any[]) => void): void }\nbus.on('box', (box: Box) => box)`,
			),
		],
		[
			'when a named callback takes it from any',
			more(
				`declare const bus: { on(name: string, handle: (...values: any[]) => void): void }\nconst handle = (box: Box) => box\nbus.on('box', handle)`,
			),
		],
		[
			'when a callback is passed as unknown',
			more(`declare const register: (handle: unknown) => void\nregister((box: Box) => box)`),
		],
		[
			'when a decorated method takes it',
			more(
				`declare const post: (...values: any[]) => any\nexport class Shop { @post add(box: Box) { return box } }\nexport const run = (shop: Shop) => shop.add({ width: 1, height: 1 })`,
			),
		],
		[
			'when a method that implements an interface takes it',
			more(
				`interface Sink { add(value: never): void }\nexport class Shop implements Sink { add(box: Box) { return box } }\nexport const run = (shop: Shop) => shop.add({ width: 1, height: 1 })`,
			),
		],
		['when a type error is ignored', more(`// @ts-ignore\nexport const box: Box = { width: 1 }`)],
		['when a type error is expected', more(`// @ts-expect-error\nexport const box: Box = { width: 'wide' }`)],
		[
			'when a type error is ignored next to a variable of it',
			more(
				`declare const show: (box: Box, size: number) => void\nconst none = { width: 1 }\n// @ts-ignore\nshow(none, '2')`,
			),
		],
		['when a file opts out of checks', more(`// @ts-nocheck\nexport const box: Box = { width: 1 }`)],
		[
			'when plain JavaScript uses the type',
			{ 'src/legacy.js': `/** @type {import('./box').Box} */\nexport const box = { width: 1 }` },
		],
		[
			'with an ignore comment',
			{ 'src/box.ts': `export type Box = {\n\twidth: number\n\t// unoptional-ignore\n\theight?: number\n}` },
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))

	test('when a global variable in another file has its name', () =>
		expectSilencedBy(
			{
				'src/shop.ts': `interface Shop { size?: number } // ← size`,
				'src/main.ts': `const shop: Shop = { size: 1 }\nexport const size = shop.size`,
				'src/more.ts': `var Shop: any = 1`,
			},
			{ 'src/use.ts': `export const open = () => globalThis.Shop` },
		))

	test.each<[string, string]>([
		['that nothing sets', `export type Box = { height?: number }`],
		['that is only read', `type Box = { height?: number }\nexport const read = (box: Box) => box.height`],
		[
			'that only a partial update sets',
			`type Box = { height?: number }\nexport const update = (change: Partial<Box>) => change\nupdate({ height: 1 })`,
		],
		[
			'of a declared interface',
			`declare global { interface Settings { theme?: string } }\nexport const settings: Settings = { theme: 'dark' }`,
		],
	])('%s', (_, source) => expectMarked({ 'src/main.ts': source }))
})
