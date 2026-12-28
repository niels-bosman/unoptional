import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const BOX = `export type Box = { width: number; height?: number } // ← height`

const boxes = (code: string): Files => ({
	'src/box.ts': BOX,
	'src/main.ts': `import type { Box } from './box'\n${code}\nexport {}`,
})

describe('reports a field that an object has before it gets the type', () => {
	test.each<[string, string]>([
		['a variable', `const keep = (box: Box) => box\nconst told = { width: 1, height: 2 }\nkeep(told)`],
		[
			'the result of a function',
			`const keep = (box: Box) => box\nconst make = () => ({ width: 1, height: 2 })\nkeep(make())`,
		],
		[
			'another type',
			`const keep = (box: Box) => box\ntype Told = { width: number; height: number }\nconst told: Told = { width: 1, height: 2 }\nkeep(told)`,
		],
		[
			'an item of a list',
			`const keep = (box: Box) => box\nconst list = [{ width: 1, height: 2 }]\nlist.map(told => keep(told))`,
		],
		['an object that a callback returns', `export const all: Box[] = [1].map(height => ({ width: 1, height }))`],
		[
			'an object that a callback returns, when every list has a method of our own',
			`declare global { interface Array<T> { put(value: T): void } }\nexport const all = (names: string[]): Box[] => names.map(name => ({ width: 1, height: name.length }))`,
		],
		['a list', `const list = [{ width: 1, height: 2 }]\nexport const all: Box[] = list`],
		['a read-only list', `const list = [{ width: 1, height: 2 }]\nexport const all: readonly Box[] = list`],
		['a field', `const shelf = { box: { width: 1, height: 2 } }\nexport const all: { box: Box } = shelf`],
		[
			'a variable, next to a null',
			`const shelf = { box: null }\nconst told = { width: 1, height: 2 }\nexport const all: { box: Box | null }[] = [shelf, { box: told }]`,
		],
		[
			'a variable, next to a string',
			`const words = ['none']\nconst list = [{ width: 1, height: 2 }]\nexport const all: (Box | string)[][] = [words, list]`,
		],
		[
			'a record',
			`const shelf: Record<string, { width: number; height: number }> = { a: { width: 1, height: 2 } }\nexport const all: Record<string, Box> = shelf`,
		],
		[
			'a promise that an async function returns',
			`const load = async () => ({ width: 1, height: 2 })\nexport const again = async (): Promise<Box> => load()`,
		],
		[
			'a variable, next to a promise of the same type',
			`const load = async (): Promise<Box> => ({ width: 1, height: 2 })\nexport const again = async (): Promise<Box> => { const loading = load(); return loading }`,
		],
		['a promise', `const load = async () => ({ width: 1, height: 2 })\nexport const box: Promise<Box> = load()`],
		[
			'one of two variables',
			`const keep = (box: Box) => box\nconst [a, b] = [{ width: 1, height: 2 }, { width: 2, height: 3 }]\nkeep(Math.random() > 0.5 ? a : b)`,
		],
		['one of two types', `const told = { width: 1, height: 2 }\nexport const box: Box | string = told`],
		['a class', `const keep = (box: Box) => box\nclass Told { width = 1; height = 2 }\nkeep(new Told())`],
	])('%s', (_, code) => expectMarked(boxes(code)))

	test('next to a component that needs less than its type gives', () =>
		expectMarked({
			'src/main.tsx': `import type { ComponentType } from 'react'\ntype IconProps = { size?: number; color?: string } // kept: an icon has no color\ntype Icon = ComponentType<{ size?: number }> // ← size\nconst House = ({ size, color }: IconProps) => <i>{size}{color}</i>\nconst icons = { house: House }\nconst Show = ({ icon: Shown }: { icon: Icon }) => <Shown size={2} />\nexport const page = [<Show icon={icons.house} />, <House size={1} color="red" />]`,
		}))

	test('a list that a component gets', () =>
		expectMarked({
			'src/main.tsx': `type Item = { name: string; city?: string } // ← city\nconst Shops = ({ items }: { items: Item[] }) => <p>{items.map(({ name, city }) => name + city)}</p>\nconst items = [{ name: 'Ada', city: 'Paris' }]\nexport const page = <Shops items={items} />`,
		}))
})

describe('stays silent about a field of an object in a variable', () => {
	const files = boxes(`const keep = (box: Box) => box\nconst told = { width: 1, height: 2 }\nkeep(told)`)
	const more = (code: string): Files => ({
		'src/more.ts': `import type { Box } from './box'\n${code}\nexport {}`,
	})

	test.each<[string, Files]>([
		[
			'that another variable leaves out',
			more(`const keep = (box: Box) => box\nconst other = { width: 1 }\nkeep(other)`),
		],
		[
			'that another variable may leave out',
			more(`const keep = (box: Box) => box\ndeclare const other: { width: number; height?: number }\nkeep(other)`),
		],
		['that a list leaves out', more(`const others = [{ width: 1 }]\nexport const all: Box[] = others`)],
		[
			'that a field of a variable leaves out',
			more(`const shelf = { box: { width: 1 } }\nexport const all: { box: Box } = shelf`),
		],
		[
			'that is any in another variable',
			more(
				`const keep = (box: Box) => box\ndeclare const loose: any\nconst other = { width: 1, height: loose }\nkeep(other)`,
			),
		],
		[
			'that is asserted in another variable',
			more(
				`const keep = (box: Box) => box\ndeclare const loose: unknown\nkeep(loose as { width: number; height: number })`,
			),
		],
		[
			'that is asserted inside another variable',
			more(
				`const keep = (box: Box) => box\ndeclare const loose: unknown\nconst other = { width: 1, height: loose as number }\nkeep(other)`,
			),
		],
		[
			'that is looked up inside another variable',
			more(
				`const keep = (box: Box) => box\nconst sizes: number[] = []\nconst other = { width: 1, height: sizes[0]! }\nkeep(other)`,
			),
		],
		[
			'that is parsed as another type',
			more(
				`const keep = (box: Box) => box\ntype Told = { width: number; height: number }\nconst parse = (text: string): Told => JSON.parse(text)\nkeep(parse(''))`,
			),
		],
		[
			'that is parsed as a record of its names',
			more(
				`const keep = (box: Box) => box\nconst told: Record<'width' | 'height', number> = JSON.parse('{}')\nkeep(told)`,
			),
		],
		[
			'that a variable for a partial copy of the type empties',
			more(`const other = { height: undefined }\nexport const change: Partial<Box> = other`),
		],
		['that is emptied later', more(`export const clear = (box: Box) => { delete box.height }`)],
		[
			'that an object left out before its type said so',
			more(`const keep = (box: Box) => box\nconst wide: { width: number } = { width: 1 }\nkeep(wide)`),
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))

	test('that a class of our own may replace under the wider type', () => {
		const shelf = `export class Shelf<T> { constructor(private item: T) {} get() { return this.item } put(item: T) { this.item = item } }`
		const main = `import { Shelf } from './shelf'\nexport type Card = { id: string; made?: string } // kept: the clerk leaves it out\nconst show = (made?: string) => made?.length // ← made\nexport const shelf = new Shelf({ id: 'a', made: 'x' })\nshow(shelf.get().made)`

		return expectSilencedBy(
			{ 'src/shelf.ts': shelf, 'src/main.ts': main },
			{
				'src/clerk.ts': `import type { Shelf } from './shelf'\nimport { shelf, type Card } from './main'\nconst empty = (cards: Shelf<Card>) => cards.put({ id: 'b' })\nempty(shelf)`,
			},
		)
	})

	test('that is a function that an old browser may lack', () =>
		expectSilencedBy(
			{
				'src/encoder.ts': `export type Encoder = { encode(text: string): object; encodeInto?(text: string, to: Uint8Array): object } // ← encodeInto`,
				'src/main.ts': `import type { Encoder } from './encoder'\nconst own = { encode: Object, encodeInto: Object }\nexport const encoder: Encoder = own`,
			},
			{
				'src/more.ts': `import type { Encoder } from './encoder'\nexport const real: Encoder = new TextEncoder()`,
			},
		))

	test.each<[string, string]>([
		['that only the same type gives', `const keep = (box: Box) => box\ndeclare const told: Box\nkeep(told)`],
		[
			'that only a required copy of the type gives',
			`const keep = (box: Box) => box\ndeclare const told: Required<Box>\nkeep(told)`,
		],
		[
			'that only objects for a partial copy of the type give',
			`export const change = (height: number): Partial<Box> => (height > 2 ? { width: 1 } : { height })`,
		],
		[
			'that only parsed data gives',
			`const keep = (box: Box) => box\nconst told: { width: number; height: number } = JSON.parse('{}')\nkeep(told)`,
		],
	])('%s', (_, code) => expectMarked({ ...boxes(code), 'src/box.ts': BOX.replace(' // ← height', '') }))
})
