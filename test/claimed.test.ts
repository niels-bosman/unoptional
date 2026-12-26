import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (parameter: string, code: string) => ({
	'src/app.tsx': `const pick = (${parameter}) => id // ← id\ntype Shop = { id: string }\n${code}`,
})
const FORMS: Array<[string, string]> = [
	['?', 'id?: string'],
	['| null', 'id: string | null'],
]
const VISIT = `const visit = (shop: Shop) => pick(shop.id)`
const DATA = `declare const data: Record<string, unknown>`

const CLAIMED: Array<[string, string, string]> = [
	[
		'a list that is cast',
		`const rows: Shop[] = [{ id: 'a' }]\nrows.map(row => pick(row.id))`,
		`${DATA}\nconst rows = (data.rows ?? []) as Shop[]\nrows.map(row => pick(row.id))`,
	],
	[
		'a list that is cast, given on as another type',
		`const show = (shop: { id: string }) => pick(shop.id)\nconst rows: Shop[] = [{ id: 'a' }]\nrows.map(row => show(row))`,
		`const show = (shop: { id: string }) => pick(shop.id)\n${DATA}\nconst rows = data.rows as Shop[]\nrows.map(row => show(row))`,
	],
	[
		'a generic that nothing checks',
		`${VISIT}\nconst load = async (): Promise<Shop> => ({ id: 'a' })\nload().then(visit)`,
		`${VISIT}\ndeclare const load: <T>(url: string) => Promise<T>\nload<Shop>('/').then(visit)`,
	],
	[
		'a generic in two steps',
		`const load = (url: string) => ({ data: { id: url } })\nconst { data } = load('/')\npick(data.id)`,
		`declare const load: <T>() => (url: string) => { data: T }\nconst { data } = load<Shop>()('/')\npick(data.id)`,
	],
	[
		'the answer to a query',
		`${VISIT}\nvisit({ id: 'a' })`,
		`${VISIT}\ndeclare const sql: <T>(parts: TemplateStringsArray) => T\nvisit(sql<Shop>\`select\`)`,
	],
	[
		'a function that says which type it is',
		`${VISIT}\nvisit({ id: 'a' })`,
		`${VISIT}\nconst isShop = (one: unknown): one is Shop => !!one\ndeclare const one: unknown\nif (isShop(one)) visit(one)`,
	],
	[
		'a function that insists on a type',
		`${VISIT}\nvisit({ id: 'a' })`,
		`${VISIT}\nfunction insist(one: unknown): asserts one is Shop { if (!one) throw new Error() }\ndeclare const one: unknown\ninsist(one)\nvisit(one)`,
	],
	[
		'a function that falls back to a generic',
		`const load = (id: string) => id || 'a'\npick(load('b'))`,
		`declare const get: <T>(key: string) => T\nconst load = (id: string) => id || get<string>('a')\npick(load('b'))`,
	],
	[
		'a ref that starts as null!',
		`import { useRef } from 'react'\nexport const App = () => { const ref = useRef<string>('a'); return <i onClick={() => { pick(ref.current) }} /> }`,
		`import { useRef } from 'react'\nexport const App = () => { const ref = useRef<string>(null!); return <i onClick={() => { pick(ref.current) }} /> }`,
	],
]

describe('stays silent when the code only says which type a value has', () => {
	describe.each(FORMS)('and keeps the %s', (_, parameter) => {
		test.each(CLAIMED)('for %s', (_, sure, claimed) => expectSilencedBy(app(parameter, sure), app(parameter, claimed)))
	})

	test('for a name that is cast before it is looked up', () => {
		const look = (key: string) =>
			app(
				'id?: string',
				`type Kind = 'a' | 'b'\nconst names: Record<Kind, string> = { a: 'x', b: 'y' }\nconst kind = ${key}\npick(names[kind])`,
			)

		return expectSilencedBy(look(`'a'`), look(`location.hash as Kind`))
	})
})

describe('stays silent when a framework fills in the value', () => {
	const decorated = (code: string) => ({
		...app(
			'id?: string',
			`declare const Query: (name: string) => ParameterDecorator\ndeclare const Body: () => ParameterDecorator\nexport class Shops { ${code} }`,
		),
		'tsconfig.json': config({ experimentalDecorators: true }),
	})

	test.each([
		['a parameter', `@Query('id') id: string`, 'pick(id)'],
		['a parameter with fields', `@Body() shop: Shop`, 'pick(shop.id)'],
	])('through a decorator on %s', (_, parameter, call) =>
		expectSilencedBy(decorated(`get() { return pick('a') }`), decorated(`get(${parameter}) { return ${call} }`)),
	)
})

describe('a field of a class that is never set', () => {
	const field = (declared: string) =>
		app('id?: string', `class Tab { ${declared}; show() { pick(this.id) } }\nnew Tab().show()`)
	const loose = { 'tsconfig.json': config({ strictPropertyInitialization: false }) }

	test('counts as missing when TypeScript does not check it', () =>
		expectSilencedBy({ ...field(`id = 'a'`), ...loose }, field(`id: string`)))

	test('does not count as missing when the constructor sets it', () =>
		expectMarked({ ...field(`id: string; constructor() { this.id = 'a' }`), ...loose }))
})

describe('still reports it', () => {
	test.each<[string, string]>([
		[
			'when a cast makes another type',
			`const show = (shop: Shop) => pick(shop.id)\nshow({ id: 'a' })\ntype Other = { id: string }\nexport const other = JSON.parse('{}') as Other`,
		],
		[
			'when a function gives back what it gets, and gets less elsewhere',
			`declare const maybe: string | undefined\nconst mark = <T,>(one: T): T => one\nconst t = (text: string): string => mark(text)\nmark(maybe)\npick(t('a'))`,
		],
		[
			'when only the list is read with a needless ?.',
			`const rows: Shop[] = [{ id: 'a' }]\nrows?.map(row => pick(row.id))`,
		],
	])('%s', (_, code) => expectMarked(app('id?: string', code)))
})
