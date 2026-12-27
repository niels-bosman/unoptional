import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (code: string, parameter = 'id?: string') => ({
	'src/app.tsx': `const pick = (${parameter}) => id // ← id\ntype Shop = { id: string }\n${code}\nexport {}`,
})
const LOOSE = { 'tsconfig.json': config({ strict: false }) }

describe('stays silent when a value may not be there yet', () => {
	test.each<[string, string, string]>([
		[
			'in a variable that a function reads too early',
			`let id = 'a'\nconst show = () => pick(id)\nshow()\nid = 'b'`,
			`let id: string\nconst show = () => pick(id)\nshow()\nid = 'b'`,
		],
		[
			'in a variable that something else has to declare',
			`const SHOP_ID: string = 'a'\npick(SHOP_ID)`,
			`declare const SHOP_ID: string\npick(SHOP_ID)`,
		],
		[
			'in a list that is only made longer',
			`const ids = new Array<string>('a', 'b')\nfor (const id of ids) pick(id)`,
			`const ids = new Array<string>(3)\nfor (const id of ids) pick(id)`,
		],
		[
			'in a list that is made from a length',
			`const ids: string[] = Array.from({ length: 3 }, () => 'a')\nids.forEach(id => pick(id))`,
			`const ids: string[] = Array.from({ length: 3 })\nids.forEach(id => pick(id))`,
		],
		[
			'in a promise that a timer ends',
			`const wait = () => new Promise<string>(done => setTimeout(() => done('a'), 10))\nwait().then(id => pick(id))`,
			`const wait = () => new Promise<string>(done => setTimeout(done, 10))\nwait().then(id => pick(id))`,
		],
	])('%s', (_, sure, unsure) => expectSilencedBy(app(sure), app(unsure)))

	test('in a field that a template sets', () => {
		const tab = (decorator: string) => ({
			...app(
				`declare const Input: () => any\ndeclare const log: () => any\nclass Tab { ${decorator} id = 'a'; show() { pick(this.id) } }\nnew Tab().show()`,
			),
			'tsconfig.json': config({ experimentalDecorators: true }),
		})

		return expectSilencedBy(tab('@log()'), tab('@Input()'))
	})
})

describe('stays silent when undefined is written over a value', () => {
	const merge = (given: string, body: string) =>
		`const visit = (shop: Shop) => pick(shop.id)\nconst step = (shop: Shop, patch: Partial<Shop>) => ${body}\nstep({ id: 'a' }, ${given})`

	test.each([
		['and the result is given on', `visit({ ...shop, ...patch })`],
		['and the result is made first', `{ const next: Shop = { ...shop, ...patch }; visit(next) }`],
	])('%s', (_, body) => expectSilencedBy(app(merge(`{ id: 'b' }`, body)), app(merge(`{ id: undefined }`, body))))

	test.each([
		['in a private package', '{ "private": true }'],
		['in a package that others may import', '{ "name": "shops" }'],
	])('next to an optional field, %s', (_, manifest) => {
		const update = (given: string) => ({
			...app(
				`export type Named = { id: string; name?: string }\nconst visit = (shop: Named) => pick(shop.id)\nconst step = (shop: Named, patch: Partial<Named>) => visit({ ...shop, ...patch })\nstep({ id: 'a', name: 'b' }, ${given})`,
			),
			'package.json': manifest,
		})

		return expectSilencedBy(update(`{ id: 'b' }`), update(`{ id: undefined }`))
	})
})

describe('stays silent when a name was never checked', () => {
	const kinds = (kind: string) =>
		`type Kind = 'a' | 'b'\nconst names: Record<Kind, string> = { a: 'x', b: 'y' }\nconst load = (): Kind => ${kind}`

	test.each<[string, string]>([
		['and is looked up', `const show = (kind: Kind) => pick(names[kind])\nshow(load())`],
		['and is looked up in place', `pick(names[load()])`],
		[
			'and a switch leaves the rest out',
			`const label = (kind: Kind): string => { switch (kind) { case 'a': return 'x'; case 'b': return 'y' } }\nconst show = (kind: Kind) => pick(label(kind))\nshow(load())`,
		],
	])('%s', (_, use) => expectSilencedBy(app(`${kinds(`'a'`)}\n${use}`), app(`${kinds(`JSON.parse('')`)}\n${use}`)))
})

describe('stays silent when a loose project hides that nothing is there', () => {
	test('because a function ends without a value', () => {
		const load = (end: string) =>
			app(`const load = (yes: boolean): string => { if (yes) return 'a'${end} }\npick(load(false))`)

		return expectSilencedBy({ ...load(`; return 'b'`), ...LOOSE }, { ...load(''), ...LOOSE })
	})

	test('because a context starts as null', () => {
		const context = (start: string) =>
			app(
				`import { createContext, useContext } from 'react'\nconst Name = createContext<string>(${start})\nexport const App = () => <i>{pick(useContext(Name))}</i>`,
				'id: string | null',
			)

		return expectSilencedBy({ ...context(`'a'`), ...LOOSE }, { ...context('null'), ...LOOSE })
	})
})

describe('still reports it', () => {
	test.each<[string, string]>([
		[
			'when a variable is set before the function runs',
			`let id: string\nid = 'a'\nconst show = () => pick(id)\nshow()`,
		],
		[
			'when a switch has a default',
			`type Kind = 'a' | 'b'\nconst label = (kind: Kind): string => { switch (kind) { case 'a': return 'x'; default: return 'y' } }\ndeclare const kind: any\npick(label(kind))`,
		],
		[
			'when a field is read from a context that starts as null!',
			`import { createContext, useContext } from 'react'\nconst Shops = createContext<Shop>(null!)\nexport const App = () => <i>{pick(useContext(Shops).id)}</i>`,
		],
		[
			'when a Partial is only given what it has',
			`const visit = (shop: Shop) => pick(shop.id)\nconst step = (shop: Shop, patch: Partial<Shop>) => visit({ ...shop, ...patch })\nstep({ id: 'a' }, {})`,
		],
	])('%s', (_, code) => expectMarked(app(code)))
})

describe('still reports null', () => {
	test.each<[string, string]>([
		[
			'when a context starts as undefined',
			`import { createContext, useContext } from 'react'\nconst Name = createContext<string | undefined>(undefined)\nexport const App = () => <i>{pick(useContext(Name))}</i>`,
		],
		[
			'when a ref starts as undefined',
			`import { useRef } from 'react'\nexport const App = () => { const at = useRef<string | undefined>(undefined); return <i onClick={() => { pick(at.current) }} /> }`,
		],
		[
			'when a name may not be in a record',
			`const names: Record<string, string> = { a: 'b' }\nconst show = (key: string) => pick(names[key])\nshow('a')`,
		],
		[
			'when a record may be filled in part',
			`const names: Partial<Record<'a' | 'b', string>> = { a: 'b' }\nObject.values(names).forEach(name => pick(name))`,
		],
	])('%s', (_, code) => expectMarked(app(code, 'id: string | null | undefined')))
})
