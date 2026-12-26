import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const API = `const api = { load: (text: string) => JSON.parse(text) }`
const box = (code: string, mark: string) => ({
	'src/box.tsx': `import { createContext, useMemo } from 'react'
type Box = { height?: number }${mark}
type Api = { load: (text: string) => Box }
type Holder = { box: Box }
interface Loose { box: any }
export const Shared = createContext<Api | null>(null)
const show = (holder: Holder) => holder.box.height
const Show = ({ box }: Holder) => <i>{box.height}</i>
show({ box: { height: 1 } })
export const Page = () => <Show box={{ height: 1 }} />
${code}`,
})

describe('stays silent when a part of a value has no type', () => {
	test.each<[string, string]>([
		['a function in an object', `${API}\nexport const typed: Api = api`],
		['a function in an object for a context', `${API}\nexport const App = () => <Shared.Provider value={api} />`],
		[
			'a function in an object from useMemo',
			`export const App = () => { const api = useMemo(() => ({ load: (text: string) => JSON.parse(text) }), []); return <Shared.Provider value={api} /> }`,
		],
		['a function in an object in an object', `${API}\nconst all = { api }\nexport const typed: { api: Api } = all`],
		['a function in a list of objects', `${API}\nconst all = [api]\nexport const typed: Api[] = all`],
		['a function in an object that is spread', `${API}\nexport const typed: Api & { id: number } = { ...api, id: 1 }`],
		[
			'a function in an object that a function makes',
			`const make = () => ({ load: (text: string) => JSON.parse(text) })\nconst use = (made: () => Api) => made().load('')\nuse(make)`,
		],
		[
			'a method of a class',
			`class Parser { load(text: string) { return JSON.parse(text) } }\nexport const typed: Api = new Parser()`,
		],
		['a property', `export const run = (loose: Loose) => show(loose)`],
		['a property that is spread', `export const App = (loose: Loose) => <Show {...loose} />`],
		[
			'a property that holds a list',
			`interface Many { boxes: any[] }\nexport const run = (all: Many): { boxes: Box[] } => all`,
		],
		[
			'an item of a tuple that is spread',
			`const all: [any] = [JSON.parse('')]\nconst use = (item: Box) => item\nuse(...all)`,
		],
	])('%s', (_, code) => expectSilencedBy(box('', ' // ← height'), box(code, '')))
})

describe('still reports it when every part has a type', () => {
	test.each<[string, string]>([
		[
			'in an object',
			`const api = { load: (text: string) => ({ height: text.length }) }\nexport const typed: Api = api`,
		],
		[
			'next to a part without one',
			`interface Mixed { box: { height: number }; rest: any }\nconst run = (item: Mixed) => show(item)\nrun({ box: { height: 1 }, rest: 1 })`,
		],
	])('%s', (_, code) => expectMarked(box(code, ' // ← height')))
})
