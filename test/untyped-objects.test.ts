import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const TYPED = `const given: Shop = { id: 'a' }`
const UNTYPED = `declare const given: any`
const app = (parameter: string, given: string, code: string) => ({
	'src/app.tsx': `const pick = (${parameter}) => id // ← id
type Shop = { id: string }
${given}
${code}`,
})
const FORMS: Array<[string, string]> = [
	['?', 'id?: string'],
	['default', `id = 'a'`],
	['| null', 'id: string | null'],
]

const TRAVELS: Array<[string, string]> = [
	['a function', `const visit = (shop: Shop) => pick(shop.id)\nvisit(given)`],
	['a function that unpacks it', `const visit = ({ id }: Shop) => pick(id)\nvisit(given)`],
	[
		'two functions',
		`const show = (shop: Shop) => pick(shop.id)\nconst visit = (shop: Shop) => show(shop)\nvisit(given)`,
	],
	['a return value', `const load = (): Shop => given\npick(load().id)`],
	['a promise', `const load = async (): Promise<Shop> => given\nload().then(shop => pick(shop.id))`],
	['a list', `const shops: Shop[] = [given]\nshops.forEach(shop => pick(shop.id))`],
	['an object', `const visit = (box: { shop: Shop }) => pick(box.shop.id)\nvisit({ shop: given })`],
	[
		'a component',
		`const Row = (props: { shop: Shop }) => <i>{pick(props.shop.id)}</i>\nexport const row = <Row shop={given} />`,
	],
	['a class', `class Tab { shop: Shop = given; visit() { pick(this.shop.id) } }\nnew Tab().visit()`],
	['a constructor', `class Tab { constructor(shop: Shop) { pick(shop.id) } }\nnew Tab(given)`],
	['a later change', `export const box: { shop: Shop } = { shop: { id: 'a' } }\nbox.shop = given\npick(box.shop.id)`],
]

describe('does not flag a value from an object without a type', () => {
	describe.each(FORMS)('and keeps the %s', (_, parameter) => {
		test.each(TRAVELS)('when it goes through %s', (_, code) =>
			expectSilencedBy(app(parameter, TYPED, code), app(parameter, UNTYPED, code)),
		)
	})
})

describe('does not flag it, whatever the reason that it has no type', () => {
	const visit = (value: string, before = '') =>
		app('id?: string', UNTYPED, `const visit = (shop: Shop) => pick(shop.id)\n${before}\nvisit(${value})`)

	test.each<[string, string, string]>([
		['any', 'given', ''],
		['a cast', 'given as Shop', ''],
		[
			'a cast from another type',
			'other as Shop',
			"const other: { id: string | undefined; name: string } = { id: undefined, name: 'a' }",
		],
		['a value that is only declared', 'shop', 'declare const shop: Shop'],
		['a field of any', 'given.shop', ''],
		['JSON.parse', `JSON.parse('{}')`, ''],
		['an item of any[]', 'list[0]', 'declare const list: any[]'],
		['an item of Record<string, any>', 'record.a', 'declare const record: Record<string, any>'],
		['a function that returns any', 'load()', 'declare const load: () => any'],
		['an object with a field of any', 'half', 'declare const half: { id: any }'],
		['a generic that nothing checks', 'made', 'declare const make: <T>() => T\nconst made: Shop = make()'],
		['@ts-ignore', '{}', '// @ts-ignore\nexport const wrong: Shop = {}'],
	])('%s', (_, value, before) => expectSilencedBy(visit(`{ id: 'a' }`), visit(value, before)))

	test('the answer of fetch', () => {
		const load = (body: string) =>
			app(
				'id?: string',
				UNTYPED,
				`const load = async (): Promise<Shop> => ${body}\nexport const visit = async () => pick((await load()).id)`,
			)

		return expectSilencedBy(load(`({ id: 'a' })`), load(`(await fetch('/shop')).json()`))
	})
})

describe('does not flag what else is filled from it', () => {
	const from = (given: string, code: string) => ({
		'src/app.tsx': `type Shop = { id: string }\n${given}\n${code}`,
	})

	test.each<[string, string]>([
		[
			'a prop',
			`const Chip = (props: { label?: string }) => <i>{props.label}</i> // ← label\nconst Row = (shop: Shop) => <Chip label={shop.id} />\nexport const row = <Row {...given} />`,
		],
		[
			'a field',
			`type Tag = { label?: string } // ← label\nconst show = (tag: Tag) => tag.label\nconst visit = (shop: Shop) => show({ label: shop.id })\nvisit(given)`,
		],
		[
			'a parameter of a constructor',
			`class Tag { constructor(label?: string) { console.log(label) } } // ← label\nconst visit = (shop: Shop) => new Tag(shop.id)\nvisit(given)`,
		],
	])('%s', (_, code) => expectSilencedBy(from(TYPED, code), from(UNTYPED, code)))

	test('in another file', () => {
		const files = {
			'src/pick.ts': `export const pick = (id?: string) => id // ← id`,
			'src/shop.ts': `import { pick } from './pick'\nexport type Shop = { id: string }\nexport const visit = (shop: Shop) => pick(shop.id)`,
		}
		const start = (value: string) => ({ 'src/start.ts': `import { visit } from './shop'\nvisit(${value})` })

		return expectSilencedBy({ ...files, ...start(`{ id: 'a' }`) }, start(`JSON.parse('{}')`))
	})
})

describe('still flags it', () => {
	const visit = `export const visit = (shop: Shop) => pick(shop.id)\nvisit({ id: 'a' })`

	test.each<[string, string]>([
		['when every object has a type', visit],
		['when any fills another type', `${visit}\ntype Other = { id: string }\nexport const other: Other = given`],
		[
			'when the code checks the value first',
			`const show = (tab: { id?: string }) => { if (tab.id) pick(tab.id) }\nshow(given)`,
		],
	])('%s', (_, code) => expectMarked(app('id?: string', UNTYPED, code)))

	test('when only a test has no type', () =>
		expectMarked({
			...app('id?: string', UNTYPED, visit),
			'src/app.test.ts': `import { visit } from './app'\nvisit(JSON.parse('{}'))`,
		}))
})
