import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const SHOW = `const show = (shop: Shop) => pick(shop.id)`
const app = (code: string) => ({
	'src/app.tsx': `const pick = (id?: string) => id // ← id\ntype Shop = { id: string }\n${SHOW}\nconst shop: Shop = { id: 'a' }\n${code}\nexport {}`,
})

describe('stays silent when our own generic function gives untyped data', () => {
	const JSON_OR_SPARE: [string, string] = ['spare', 'JSON.parse(key)']

	test.each<[string, string, string]>([
		['as it is', '=> VALUE', `show(load('a', shop))`],
		['with a cast', '=> VALUE as T', `show(load('a', shop))`],
		['or a spare value', '=> VALUE ?? spare', `show(load('a', shop))`],
		['in one branch', '=> key ? VALUE : spare', `show(load('a', shop))`],
		['by way of a variable', '=> { const found: T = VALUE; return found }', `show(load('a', shop))`],
		['set later', '=> { let found = spare; found = VALUE; return found }', `show(load('a', shop))`],
	])('%s', (_, body, use) => {
		const load = (value: string) =>
			app(`const load = <T,>(key: string, spare: T): T ${body.replace('VALUE', value)}\n${use}`)

		return expectSilencedBy(load(JSON_OR_SPARE[0]), load(JSON_OR_SPARE[1]))
	})

	test.each<[string, string]>([
		['in a list', `const load = <T,>(spare: T): T[] => [VALUE as T]\nload(shop).forEach(one => show(one))`],
		['in a pair', `const load = <T,>(spare: T): [T] => [VALUE as T]\nconst [one] = load(shop)\nshow(one)`],
		[
			'in an object',
			`const load = <T,>(spare: T): { data: T } => ({ data: VALUE })\nconst { data } = load(shop)\nshow(data)`,
		],
		['in a promise', `const load = async <T,>(spare: T): Promise<T> => VALUE\nload(shop).then(one => show(one))`],
		[
			'through another one',
			`const read = <T,>(spare: T): T => VALUE\nconst load = <T,>(spare: T): T => read(spare)\nshow(load(shop))`,
		],
		['from an object', `const store = { load: <T,>(spare: T): T => VALUE }\nshow(store.load(shop))`],
		[
			'from a generic class',
			`class Box<T> { constructor(readonly spare: T) {} load(spare = this.spare): T { return VALUE } }\nshow(new Box(shop).load())`,
		],
	])('%s', (_, code) =>
		expectSilencedBy(app(code.replace('VALUE', 'spare')), app(code.replace('VALUE', `JSON.parse('')`))),
	)

	test('from another file', () => {
		const files = (value: string) => ({
			...app(`import { load } from './load'\nshow(load(shop))`),
			'src/load.ts': `export const load = <T>(spare: T): T => ${value}`,
		})

		return expectSilencedBy(files('spare'), files(`JSON.parse('')`))
	})
})

describe('stays silent when untyped data goes in under another type', () => {
	const boxes = (value: string, use: string) =>
		app(`type Box = { id: string; size: number }\nconst boxes: Box[] = ${value}\n${use}`)

	test.each([
		['in a call', `boxes.forEach(box => show(box))`],
		['by the name of a function', `boxes.forEach(show)`],
		['in a function with a type of its own', `boxes.forEach((one: Shop) => pick(one.id))`],
		[
			'under a third type',
			`type Bag = { id: string; size: number }\nconst step = (bag: Bag) => show(bag)\nboxes.forEach(box => step(box))`,
		],
	])('%s', (_, use) => expectSilencedBy(boxes(`[{ id: 'a', size: 1 }]`, use), boxes(`JSON.parse('')`, use)))

	test('in one field', () => {
		const box = (id: string) =>
			app(`type Box = { id: string; size: number }\nconst box: Box = { id: ${id}, size: 1 }\nshow(box)`)

		return expectSilencedBy(box(`'a'`), box(`JSON.parse('')`))
	})
})

describe('still reports it', () => {
	test.each([
		['when a generic function gives back what it gets', `const load = <T,>(spare: T): T => spare\nshow(load(shop))`],
		[
			'when a generic function makes what it is asked for',
			`class Tab { id = 'a' }\nconst make = <T,>(Made: new () => T): T => new Made()\nshow(make(Tab))`,
		],
		[
			'when untyped data comes next to the generic value',
			`const load = <T,>(data: T): { data: T; error: any } => ({ data, error: JSON.parse('') })\nshow(load(shop).data)`,
		],
		[
			'when a generic function starts from an empty object',
			`const load = <T,>(one: T): Record<string, T> => { const all: Record<string, T> = Object.create(null); all.a = one; return all }\nload(shop)\nshow(shop)`,
		],
	])('%s', (_, code) => expectMarked(app(code)))
})
