import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (parameter: string, given: string, code: string) => ({
	'src/app.tsx': `import { useMemo, useRef, useState } from 'react'\nconst pick = (${parameter}) => id // ← id\n${given}\n${code}\nexport { useMemo, useRef, useState }`,
})
const TYPED = `const given: string = 'a'`
const UNTYPED = `declare const given: any`
const FORMS: Array<[string, string]> = [
	['?', 'id?: string'],
	['default', `id = 'a'`],
	['| null', 'id: string | null'],
]
const EACH = `ids.forEach(id => pick(id))`

const HOLDERS: Array<[string, string]> = [
	['a list', `const ids: string[] = [given]\n${EACH}`],
	['a list that a loop walks', `const ids: string[] = [given]\nfor (const id of ids) pick(id)`],
	['a list that is filled later', `const ids: string[] = []\nids.push(given)\n${EACH}`],
	['a list that a function returns', `const load = (): string[] => [given]\nload().forEach(id => pick(id))`],
	[
		'a list that a promise gives',
		`const load = async (): Promise<string[]> => [given]\nconst run = async () => { for (const id of await load()) pick(id) }\nrun()`,
	],
	['the result of map', `const ids: string[] = ['b'].map(() => given)\n${EACH}`],
	['the result of filter', `const ids: string[] = [given].filter(Boolean)\n${EACH}`],
	['the result of reduce', `const ids = ['b'].reduce<string[]>(all => [...all, given], [])\n${EACH}`],
	['the results of promises', `Promise.all([given]).then((ids: string[]) => ids.map(id => pick(id)))`],
	['a set', `const ids = new Set<string>([given])\nfor (const id of ids) pick(id)`],
	['a map', `const ids = new Map<string, string>()\nids.set('b', given)\n${EACH}`],
	['a record', `const ids: Record<string, string> = { b: given }\nfor (const id of Object.values(ids)) pick(id)`],
	['a tuple', `const pair = (): [string, string] => ['b', given]\nconst [, id] = pair()\npick(id)`],
	[
		'a field with a list',
		`type Box = { ids: string[] }\nconst show = (box: Box) => box.ids.map(id => pick(id))\nshow({ ids: [given] })`,
	],
	[
		'a prop with a list',
		`const List = ({ ids }: { ids: string[] }) => <i>{ids.map(id => pick(id))}</i>\nexport const App = () => <List ids={[given]} />`,
	],
	['a list with a type of its own', `const rows = [{ id: given }]\nrows.map((row: { id: string }) => pick(row.id))`],
	['useMemo', `export const App = () => { const id = useMemo<string>(() => given, []); return <i>{pick(id)}</i> }`],
	[
		'the setter of a state',
		`export const App = () => { const [id, set] = useState('a'); return <i onClick={() => { set(given) }}>{pick(id)}</i> }`,
	],
	[
		'a ref that is set later',
		`export const App = () => { const ref = useRef('a'); ref.current = given; return <i>{pick(ref.current)}</i> }`,
	],
	[
		'a field that is set later',
		`class Tab { id = 'a'; load() { this.id = given } show() { pick(this.id) } }\nconst tab = new Tab()\ntab.load()\ntab.show()`,
	],
]

describe('follows a value without a type into what holds it', () => {
	describe.each(FORMS)('and keeps the %s', (_, parameter) => {
		test.each(HOLDERS)('when it is in %s', (_, code) =>
			expectSilencedBy(app(parameter, TYPED, code), app(parameter, UNTYPED, code)),
		)
	})
})

describe('stays silent when the whole list has no type', () => {
	const rows = (type: string) => `declare const load: () => ${type}\nconst rows = load()`

	test.each([
		['and its items get one', `rows.forEach((id: string) => pick(id))`],
		['and it gets one', `const ids: string[] = rows\n${EACH}`],
		['and it is given on', `const show = (ids: string[]) => { for (const id of ids) pick(id) }\nshow(rows)`],
	])('%s', (_, code) =>
		expectSilencedBy(app('id?: string', rows('string[]'), code), app('id?: string', rows('any'), code)),
	)
})

describe('still reports it', () => {
	test.each<[string, string]>([
		[
			'when filter takes out what is missing',
			`declare const load: () => Array<string | undefined>\nload().filter(id => id !== undefined).forEach(id => pick(id))`,
		],
		[
			'when a loop adds to what it reads',
			`let next = given\nfor (const more of ['b', 'c']) { pick(next); next = next + more }`,
		],
		[
			'when only another list is filled from any',
			`declare const loose: any\nexport const others: string[] = [loose]\nconst ids: string[] = [given]\n${EACH}`,
		],
		[
			'when a state is only set to typed values',
			`export const App = () => { const [id, set] = useState('a'); return <i onClick={() => { set(old => old + given) }}>{pick(id)}</i> }`,
		],
	])('%s', (_, code) => expectMarked(app('id?: string', TYPED, code)))
})
