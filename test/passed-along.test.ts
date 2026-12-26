import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (parameter: string, given: string, code: string) => ({
	'src/app.tsx': `const pick = (${parameter}) => id // ← id\n${given}\n${code}`,
})
const TYPED = `const given: string = 'a'`
const UNTYPED = `declare const given: any`
const FORMS: Array<[string, string]> = [
	['?', 'id?: string'],
	['default', `id = 'a'`],
	['| null', 'id: string | null'],
]
const HANDLERS = `const handlers: Handlers = { open: one => { pick(one) } }`

const TRAVELS: Array<[string, string]> = [
	[
		'a callback',
		`type Show = (one: string) => void\nconst each = (show: Show) => { show(given) }\neach(one => { pick(one) })`,
	],
	[
		'a callback with a name',
		`const each = (show: (one: string) => void) => { show(given) }\nconst visit = (one: string) => { pick(one) }\neach(visit)`,
	],
	[
		'a callback that is handed on',
		`type Show = (one: string) => void\nconst each = (show: Show) => { show(given) }\nconst twice = (run: Show) => { each(run) }\ntwice(one => { pick(one) })`,
	],
	[
		'a callback that unpacks it',
		`type Show = (box: { one: string }) => void\nconst each = (show: Show) => { show({ one: given }) }\neach(({ one }) => { pick(one) })`,
	],
	[
		'a method of an interface',
		`interface Shower { show(one: string): void }\nconst shower: Shower = { show(one) { pick(one) } }\nshower.show(given)`,
	],
	[
		'a class that implements an interface',
		`interface Shower { show(one: string): void }\nclass Tab implements Shower { show(one: string) { pick(one) } }\nconst shower: Shower = new Tab()\nshower.show(given)`,
	],
	['an object of handlers', `type Handlers = { open: (one: string) => void }\n${HANDLERS}\nhandlers.open(given)`],
	[
		'a handler that is looked up',
		`type Handlers = Record<string, (one: string) => void>\n${HANDLERS}\nhandlers['open']?.(given)`,
	],
	[
		'a function that a function returns',
		`const make = (): ((one: string) => void) => one => { pick(one) }\nmake()(given)`,
	],
	['a getter', `class Tab { get one(): string { return given } }\npick(new Tab().one)`],
	[
		'a private field of a class',
		`class Tab { constructor(private readonly one: string) {} show() { pick(this.one) } }\nnew Tab(given).show()`,
	],
	[
		'a field that a constructor sets',
		`class Tab { one: string; constructor(one: string) { this.one = one } show() { pick(this.one) } }\nnew Tab(given).show()`,
	],
	[
		'super',
		`class Base { constructor(private readonly one: string) {} show() { pick(this.one) } }\nclass Tab extends Base { constructor(one: string) { super(one) } }\nnew Tab(given).show()`,
	],
	['a generic that gives back what it gets', `const same = <T,>(one: T): T => one\npick(same<string>(given))`],
	[
		'useState',
		`import { useState } from 'react'\nexport const App = () => { const [one] = useState<string>(given); return <i>{pick(one)}</i> }`,
	],
]

describe('follows a value without a type to where it ends up', () => {
	describe.each(FORMS)('and keeps the %s', (_, parameter) => {
		test.each(TRAVELS)('when it goes through %s', (_, code) =>
			expectSilencedBy(app(parameter, TYPED, code), app(parameter, UNTYPED, code)),
		)
	})
})

describe('stays silent when a library calls our function with any', () => {
	const visit = `const visit = (one: string) => { pick(one) }`
	const on = (type: string) =>
		app('id?: string', `declare const on: (run: (one: ${type}) => void) => void`, `${visit}\non(visit)`)

	test('that has a name', () => expectSilencedBy(on('string'), on('any')))
})

describe('still reports it', () => {
	test.each<[string, string]>([
		[
			'when a getter fills the field first',
			`class Tab { private made?: string = undefined; get one(): string { if (!this.made) this.made = 'a'; return this.made } }\npick(new Tab().one)`,
		],
		[
			'when a field that starts empty is checked before the call',
			`class Tab { made: string | undefined = undefined; show() { if (this.made) pick(this.made) } }\nnew Tab().show()`,
		],
		[
			'when a library takes the class as a value',
			`declare const register: (make: new (...all: any[]) => object) => void\nclass Tab { constructor(private readonly one: string) {} show() { pick(this.one) } }\nregister(Tab)\nnew Tab('a').show()`,
		],
	])('%s', (_, code) => expectMarked(app('id?: string', TYPED, code)))
})
