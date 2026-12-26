import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const app = (code: string, parameter = 'id?: string') => ({
	'src/app.tsx': `const pick = (${parameter}) => id // ← id\ntype Shop = { id: string }\n${code}\nexport {}`,
})
const SURE = `const given: string = 'a'`
const UNTYPED = `const given: any = JSON.parse('')`
const REACT = `import { useState } from 'react'`
const BOX = `interface Box { one(): string }`
const SHOW_BOX = `const show = (box: Box) => pick(box.one())`
const SHOW_LOADED = `const show = (load: () => string) => pick(load())`

const expectSilencedByUntyped = (code: string, parameter = 'id?: string') =>
	expectSilencedBy(app(`${SURE}\n${code}`, parameter), app(`${UNTYPED}\n${code}`, parameter))

describe('stays silent when nobody checked what a function gives back', () => {
	test.each<[string, string]>([
		[
			'through a method of an interface',
			`${BOX}\nclass Tab implements Box { one(): string { return given } }\n${SHOW_BOX}\nshow(new Tab())`,
		],
		['through a method written in an object', `${BOX}\n${SHOW_BOX}\nshow({ one() { return given } })`],
		[
			'through a class that is not given itself',
			`${BOX}\nclass Tab implements Box { one(): string { return 'a' } }\nclass Row implements Box { one(): string { return given } }\n${SHOW_BOX}\nshow(new Tab())`,
		],
		[
			'through an abstract method',
			`abstract class Base { abstract one(): string; show() { pick(this.one()) } }\nclass Tab extends Base { one(): string { return given } }\nnew Tab().show()`,
		],
		['through a callback', `${SHOW_LOADED}\nshow(() => given)`],
		['through a callback with a name', `const load = (): string => given\n${SHOW_LOADED}\nshow(load)`],
		[
			'through a callback that is handed on twice',
			`${SHOW_LOADED}\nconst twice = (load: () => string) => show(load)\ntwice(() => given)`,
		],
		[
			'through a callback that is waited for',
			`const show = async (load: () => Promise<string>) => pick(await load())\nshow(async () => given)`,
		],
		[
			'through a prop',
			`const Tab = ({ load }: { load: () => string }) => <i>{pick(load())}</i>\nexport const App = () => <Tab load={() => given} />`,
		],
		[
			'through a getter',
			`class Tab { get one(): string { return given } set one(id) { console.log(id) } }\npick(new Tab().one)`,
		],
	])('%s', (_, code) => expectSilencedByUntyped(code))

	test('because its overloads say more than its code', () => {
		const load = (value: string) =>
			app(
				`function load(): string\nfunction load(id: string): string\nfunction load(id?: string): any { return ${value} }\npick(load())`,
			)

		return expectSilencedBy(load(`'a'`), load(`JSON.parse('')`))
	})

	test('in a field that a class fills for an interface', () =>
		expectSilencedByUntyped(
			`interface Box { one: string }\nclass Tab implements Box { one: string = given }\nconst show = (box: Box) => pick(box.one)\nshow(new Tab())`,
		))
})

describe('stays silent when nobody checked what a hook of our own gives back', () => {
	test.each<[string, string]>([
		[
			'in an object',
			`const useShop = () => { const [id, set] = useState('a'); return { id, load: () => set(given) } }\nexport const App = () => { const { id } = useShop(); return <i>{pick(id)}</i> }`,
		],
		[
			'in a list',
			`const useShop = () => { const [id, set] = useState('a'); return [id, () => set(given)] as const }\nexport const App = () => { const [id] = useShop(); return <i>{pick(id)}</i> }`,
		],
		[
			'and a prop sets it',
			`const Field = ({ onPick }: { onPick: (id: string) => void }) => <i onClick={() => onPick(given)} />\nexport const App = () => { const [id, set] = useState('a'); return <><Field onPick={set} />{pick(id)}</> }`,
		],
		[
			'and a callback sets it',
			`const run = (done: (id: string) => void) => { done(given) }\nexport const App = () => { const [id, set] = useState('a'); run(set); return <i>{pick(id)}</i> }`,
		],
	])('%s', (_, code) => expectSilencedBy(app(`${REACT}\n${SURE}\n${code}`), app(`${REACT}\n${UNTYPED}\n${code}`)))
})

describe('stays silent when an unchecked value goes by another name', () => {
	test.each<[string, string]>([
		['that a type has too', `const Id: string = given\ntype Id = string\npick(Id)`],
		['that a type parameter hides', `const show = <T extends Shop>(shop: T) => pick(shop.id)\nshow(given as any)`],
	])('%s', (_, code) =>
		expectSilencedBy(app(`${SURE}\n${code.replace('given as any', '{ id: given }')}`), app(`${UNTYPED}\n${code}`)),
	)
})

describe('sees that nobody checked it in another file', () => {
	const files: Files = {
		'src/box.ts': `export interface Box { one(): string }\n`,
		'src/pad.ts': `export const pad = (size = 'a') => size // ← size\n`,
		'src/load.ts': `export const load = (): string => 'a'\n`,
		'src/tab.ts': `import type { Box } from './box'\nimport { load } from './load'\nexport class Tab implements Box { one(): string { return load() } }\n`,
		'src/show.ts': `import type { Box } from './box'\nimport { pad } from './pad'\nexport const show = (box: Box) => pad(box.one())\n`,
		'src/main.ts': `import { show } from './show'\nimport { Tab } from './tab'\nshow(new Tab())\n`,
	}

	test.each<[string, Files]>([
		['that the method calls', { 'src/load.ts': `export const load = (): string => JSON.parse('')\n` }],
		[
			'that also fills the interface',
			{
				'src/row.ts': `import type { Box } from './box'\nexport class Row implements Box { one(): string { return JSON.parse('') } }\n`,
			},
		],
	])('%s', (_, edit) => expectSilencedBy(files, edit))
})

describe('still reports it', () => {
	test.each<[string, string]>([
		[
			'when a class made elsewhere gives a generic value back',
			`interface Box<T> { one(): T }\nclass Tab<T> implements Box<T> { private kept: T | undefined; keep(one: T) { this.kept = one } one(): T { return this.kept! } }\nconst show = (box: Box<string>) => pick(box.one())\nshow(new Tab<string>())`,
		],
		[
			'when the interface is cast somewhere',
			`${BOX}\nclass Tab implements Box { one(): string { return 'a' } }\n${SHOW_BOX}\nshow(new Tab())\nconst other = {} as unknown as Box\nconsole.log(other)`,
		],
		[
			'when the result may be missing and is checked',
			`${UNTYPED}\ninterface Box { one(): string | undefined }\nclass Tab implements Box { one(): string | undefined { return given } }\nconst show = (box: Box) => { const id = box.one(); if (id) pick(id) }\nshow(new Tab())`,
		],
	])('%s', (_, code) => expectMarked(app(code)))
})
