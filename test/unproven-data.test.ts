import { describe, test } from 'bun:test'
import { expectMarked, type Files } from './support/workspace.ts'

const LIBRARY: Files = {
	'node_modules/library/package.json': '{ "name": "library", "version": "1.0.0", "types": "index.d.ts" }',
	'node_modules/library/index.d.ts': `
export declare const http: { get<T = any>(url: string): Promise<{ data: T }> }
export declare function useQuery<T>(options: { queryFn: () => T | Promise<T> }): { data: T }
export declare function useState<T>(first: T): [T, (next: T) => void]
export type Schema<T> = { output: T }
export type Infer<S extends Schema<any>> = S['output']
export declare function object<F extends Record<string, Schema<any>>>(fields: F): Schema<{ [K in keyof F]: Infer<F[K]> }>
export declare const string: Schema<string>`,
	'src/load.ts': `export const load = async <T>(url: string): Promise<T> => (await fetch(url)).json()`,
}

type Source = (type: string) => string

const PROVEN: Record<string, Source> = {
	written: type => `const rows: ${type}[] = [{ id: 'a', made: 'x' }]`,
	returned: type => `const all = async (): Promise<${type}[]> => [{ id: 'a', made: 'x' }]\nconst rows = await all()`,
	queried: type => `const { data: rows } = useQuery<${type}[]>({ queryFn: () => [{ id: 'a', made: 'x' }] })`,
}

const UNPROVEN: Record<string, Source> = {
	parsed: type => `const rows: ${type}[] = JSON.parse('[]')`,
	fetched: type => `const rows: ${type}[] = await (await fetch('a')).json()`,
	asserted: type => `const rows = (await (await fetch('a')).json()) as ${type}[]`,
	returned: type => `const all = async (): Promise<${type}[]> => (await fetch('a')).json()\nconst rows = await all()`,
	chosen: type => `const rows = await load<${type}[]>('a')`,
	inferred: type => `const rows: ${type}[] = await load('a')`,
	library: type => `const { data: rows } = await http.get<${type}[]>('a')`,
	queried: type => `const { data: rows } = useQuery<${type}[]>({ queryFn: async () => (await fetch('a')).json() })`,
	queriedLater: type =>
		`const { data: rows } = useQuery<${type}[]>({ queryFn: () => fetch('a').then(found => found.json()) })`,
	queriedByChoice: type => `const { data: rows } = useQuery({ queryFn: () => load<${type}[]>('a') })`,
	queriedByLibrary: type =>
		`const { data: rows } = useQuery({ queryFn: () => http.get<${type}[]>('a').then(found => found.data) })`,
	queriedAndTyped: type =>
		`const { data: rows } = useQuery<${type}[]>({ queryFn: () => http.get<${type}[]>('a').then(found => found.data) })`,
	stored: type =>
		`const [rows, setRows] = useState<${type}[]>([])\nfetch('a').then(async found => setRows(await found.json()))`,
}

const IMPORTS = `import { http, object, string, useQuery, useState, type Infer } from 'library'\nimport { load } from './load'`

const programs = (sources: Record<string, Source>, type: string, use: string, mark: string): Files =>
	Object.fromEntries(
		Object.entries(sources).map(([name, source]) => [
			`src/${name}${mark === '' ? '' : '-proven'}.ts`,
			`${IMPORTS}
type Row = { id: string; made: string }
const schema = object({ id: string, made: string })
type Card = { made: string }
const show = (made?: string) => made ?? 'never'${mark}
${source(type)}
${use}
export const used = [http, useQuery, useState, load, schema]`,
		]),
	)

describe.each([
	['a type with a name', 'Row'],
	['a type written in place', '{ id: string; made: string }'],
	['a type made from a schema', 'Infer<typeof schema>'],
])('reports only proven data of %s', (_, type) => {
	test.each([
		['a loop', `for (const row of rows) show(row.made)`],
		['a loop that takes it apart', `for (const { made } of rows) show(made)`],
		['a loop that renames it', `for (const { made: other } of rows) show(other)`],
		['a loop over entries', `for (const [, { made }] of rows.entries()) show(made)`],
		['a loop over a map', `for (const { made } of new Map(rows.map(row => [row.id, row])).values()) show(made)`],
		['a loop over what is left', `for (const { made } of rows.map(({ id, ...rest }) => rest)) show(made)`],
		['a callback', `rows.map(row => show(row.made))`],
		['a callback that takes it apart', `rows.map(({ made }) => show(made))`],
		['a function', `const render = (row: ${type}) => show(row.made)\nrows.forEach(row => render(row))`],
		['a function that takes it apart', `const render = ({ made }: ${type}) => show(made)\nrows.forEach(render)`],
		['an index', `show(rows[0]!.made)`],
		['the first of the list', `const [first] = rows\nif (first) show(first.made)`],
		['a search', `const found = rows.find(row => row.id === 'a')\nif (found) show(found.made)`],
		['a list of values', `for (const made of rows.map(row => row.made)) show(made)`],
		['a copy', `for (const row of rows.map(row => ({ ...row, more: 1 }))) show(row.made)`],
		['another object', `for (const row of rows.map(({ made }) => ({ made }))) show(row.made)`],
		['another type', `const cards: Card[] = rows\nfor (const card of cards) show(card.made)`],
		[
			'cards made from it',
			`const cards: Card[] = rows.map(row => ({ made: row.made }))\ncards.map(card => show(card.made))`,
		],
		['cards that copy it', `const cards: Card[] = rows.map(row => ({ ...row }))\ncards.map(card => show(card.made))`],
		[
			'four types in a row',
			`type Two = { made: string }\ntype Three = { made: string }\nconst cards: Card[] = rows\nconst twos: Two[] = cards\nconst threes: Three[] = twos.map(({ made }) => ({ made }))\nfor (const three of threes) show(three.made)`,
		],
		[
			'cards added in a loop',
			`const cards: Card[] = []\nfor (const { made } of rows) cards.push({ made })\ncards.map(card => show(card.made))`,
		],
		[
			'a function that makes a card',
			`const cardOf = (row: ${type}) => ({ made: row.made })\nconst cards: Card[] = rows.map(cardOf)\ncards.map(card => show(card.made))`,
		],
		[
			'a query that makes cards',
			`const { data: cards } = useQuery<Card[]>({ queryFn: () => rows.map(({ made }) => ({ made })) })\ncards.map(card => show(card.made))`,
		],
		[
			'a function that asks for a card',
			`const render = (card: Card) => show(card.made)\nrows.forEach(row => render(row))`,
		],
	])('through %s', (_, use) =>
		expectMarked({
			...LIBRARY,
			...programs(PROVEN, type, use, ' // ← made'),
			...programs(UNPROVEN, type, use, ''),
		}),
	)
})
