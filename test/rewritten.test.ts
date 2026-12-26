import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (given: string, code: string, parameter = 'id?: string') => ({
	'src/app.tsx': `import { createContext, useContext } from 'react'\nconst pick = (${parameter}) => id // ← id\n${given}\n${code}\nexport { createContext, useContext }`,
})
const TYPED = `const given: string = 'a'`
const UNTYPED = `declare const given: any`
const EACH = `ids.forEach(id => pick(id))`

const expectSilencedByUntyped = (code: string) => expectSilencedBy(app(TYPED, code), app(UNTYPED, code))

describe('stays silent when untyped data is written over a value', () => {
	test.each([
		['of a parameter', `const show = (id: string) => { id = given; pick(id) }\nshow('b')`],
		[
			'of a parameter that may be missing',
			`const show = (id?: string) => { id ??= given; pick(id) }\nshow('b')\nshow()`,
		],
		['of a parameter that may be empty', `const show = (id: string) => { id ||= given; pick(id) }\nshow('b')`],
		[
			'of a field that is taken out',
			`const show = ({ id }: { id: string }) => { id = given; pick(id) }\nshow({ id: 'b' })`,
		],
		[
			'by way of another parameter',
			`const show = (id: string, next: string) => { id = next; pick(id) }\nshow('b', given)`,
		],
		['in one branch', `const show = (on: boolean) => { let id = 'b'; if (on) id = given; pick(id) }\nshow(true)`],
		['with a list on both sides', `let id = 'b'\n;[id] = [given]\npick(id)`],
		['in a swap', `let id = 'b'\nlet other = given\n;[id, other] = [other, id]\npick(id)`],
		['in a helper', `const tidy = (text: string) => { text = given; return text }\npick(tidy('b'))`],
	])('%s', (_, code) => expectSilencedByUntyped(code))

	test.each([
		['by a loop', `for (id of [given]) console.log(id)`],
		['by a second var', `var id: string = given`],
	])('%s', (_, code) => {
		const show = (code: string) => app(UNTYPED, `var id: string = 'b'\n${code}\npick(id)`)

		return expectSilencedBy(show(''), show(code))
	})
})

describe('stays silent when untyped data is only the spare value', () => {
	test.each([
		['of a parameter', `const show = (id = given) => pick(id)\nshow()\nshow('b')`],
		['of a field', `const show = ({ id = given }: { id?: string }) => pick(id)\nshow({})\nshow({ id: 'b' })`],
		['of a list', `const show = (ids: string[] = [given]) => { ${EACH} }\nshow()\nshow(['b'])`],
		[
			'that another parameter brings',
			`const show = (other: string, id = other) => pick(id)\nshow(given)\nshow(given, 'b')`,
		],
	])('%s', (_, code) => expectSilencedByUntyped(code))

	test('and null goes past it', () => {
		const show = (given: string) =>
			app(given, `const show = (id: string = 'b') => pick(id)\nshow(given)\nshow()`, 'id: string | null')

		return expectSilencedBy(show(TYPED), show(UNTYPED))
	})
})

describe('stays silent when untyped data is put into', () => {
	test.each([
		['a list that a function got', `const show = (ids: string[]) => { ids.push(given); ${EACH} }\nshow(['b'])`],
		[
			'the key of a map',
			`const ids = new Map<string, string>()\nids.set(given, 'b')\nfor (const [id] of ids) pick(id)`,
		],
		['a map made from pairs', `const ids = new Map<string, string>([['b', given]])\n${EACH}`],
		[
			'an object made from pairs',
			`const ids: Record<string, string> = Object.fromEntries([['b', given]])\nObject.values(ids).forEach(id => pick(id))`,
		],
		['a pair in a list', `const all: Array<[string, string]> = [['b', given]]\nfor (const [, id] of all) pick(id)`],
		['a pair that a function takes apart', `const show = ([, id]: [string, string]) => pick(id)\nshow(['b', given])`],
		['a generator', `function* load(): Generator<string> { yield given }\nfor (const id of load()) pick(id)`],
		[
			'a context',
			`const Name = createContext('b')\nconst Tab = () => <i>{pick(useContext(Name))}</i>\nexport const App = () => <Name.Provider value={given}><Tab /></Name.Provider>`,
		],
	])('%s', (_, code) => expectSilencedByUntyped(code))
})

describe('still reports it', () => {
	test.each([
		['when typed values are swapped', `let id = 'b'\nlet other = given\n;[id, other] = [other, id]\npick(id)`],
		[
			'when a helper got untyped data elsewhere',
			`declare const loose: any\nconst tidy = (text: string) => text\ntidy(loose)\npick(tidy('b'))`,
		],
		[
			'when a helper of a helper got untyped data elsewhere',
			`declare const loose: any\nconst mark = <T,>(one: T): T => one\nconst tidy = (text: string): string => { const found = text; return mark(found) }\ntidy(loose)\npick(tidy('b'))`,
		],
		['when an empty list is given a type', `const ids = [] as string[]\nids.push(given)\n${EACH}`],
		[
			'when reduce starts with an empty list',
			`const ids = ['b'].reduce((all, id) => [...all, id], [] as string[])\n${EACH}`,
		],
		[
			'when an empty map gets its type from the variable',
			`const ids: Map<string, string> = new Map()\nids.set('b', given)\n${EACH}`,
		],
		[
			'when the types of a generator are loose elsewhere',
			`function* load(): Generator<string, any, any> { yield given }\nfor (const id of load()) pick(id)`,
		],
	])('%s', (_, code) => expectMarked(app(TYPED, code)))
})
