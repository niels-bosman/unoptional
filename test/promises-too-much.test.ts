import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (parameter: string, code: string) => ({
	'src/app.ts': `const pick = (${parameter}) => id // ← id\n${code}`,
})
const OPTIONAL = 'id?: string'
const UNDEFINED = 'id: string | undefined'
const NULLABLE = 'id: string | null'

describe('stays silent when a function of JavaScript gives less than its type says', () => {
	const values = (type: string, use: string) => `declare const patch: ${type}\n${use}`
	const each = `Object.entries(patch).forEach(([, value]) => pick(value))`
	const every = `Object.entries(patch).every(([key, value]) => key && pick(value))`
	const loop = `for (const value of Object.values(patch)) pick(value)`
	const write = (type: string) => `declare const thing: ${type}\nconst text = JSON.stringify(thing)\npick(text)`

	test.each<[string, string, string]>([
		['Object.entries of a Partial', values('Record<"a", string>', each), values('Partial<Record<"a", string>>', each)],
		['Object.entries of optional fields', values('{ a: string }', every), values('{ a?: string }', every)],
		['Object.values of optional fields', values('{ a: string }', loop), values('{ a?: string }', loop)],
		['JSON.stringify of unknown', write('{ a: 1 }'), write('unknown')],
		['JSON.stringify of undefined', write('string'), write('string | undefined')],
	])('%s', async (_, sure, unsure) => {
		await expectSilencedBy(app(OPTIONAL, sure), app(OPTIONAL, unsure))
		await expectSilencedBy(app(UNDEFINED, sure), app(UNDEFINED, unsure))
	})

	test('a group of a regular expression that did not match', () => {
		const swap = (body: string) =>
			`type Swap = (all: string, one: string) => string\nconst swap = (text: string, to: Swap) => ${body}\nexport const run = (text: string) => swap(text, (all, one) => { pick(one); return all })`

		return expectSilencedBy(
			app(OPTIONAL, swap(`to(text, 'a')`)),
			app(OPTIONAL, swap(`text.replace(/a(b)?/g, (all, one) => to(all, one))`)),
		)
	})
})

describe('stays silent when TypeScript cannot tell which overload runs', () => {
	const hash = (config: string, missing: string) =>
		`${config}\ndeclare function hash(config: Config): string\ndeclare function hash(config: null): ${missing}\nexport const run = (config: Config | null) => config && pick(hash(config))`
	const known = `type Config = { a: 1 }`
	const unknown = `import type { Config } from '@shop/not-built'`

	test.each([
		['null', NULLABLE],
		['undefined', OPTIONAL],
	])('because a package is not built, and one of them gives %s', (missing, parameter) =>
		expectSilencedBy(app(parameter, hash(known, missing)), app(parameter, hash(unknown, missing))),
	)
})

describe('stays silent when a later spread can undo a value', () => {
	const merge = (type: string, first: string, given: string) =>
		`const base = { id: 'a' }\ntype Options = ${type}\ndeclare const isThere: <T>(one: T | null | undefined) => one is T\nconst run = (options: Options, more?: Options) => { const all: { id: string } = { ...base, ...${given} }; return [more, pick(all.id)] }\nrun(${first})\nrun(${first}, { id: 'c' })`

	test.each([
		['', 'options'],
		[' that is only there sometimes', '(isThere(more) ? more : {})'],
	])('of an object%s', (_, given) =>
		expectSilencedBy(
			app(OPTIONAL, merge('{ id: string }', `{ id: 'b' }`, given)),
			app(OPTIONAL, merge('{ id?: string }', '{}', given)),
		),
	)

	test('but not when the value is written after it', () =>
		expectMarked(
			app(
				OPTIONAL,
				`export const run = (options: { id?: string }) => { const all = { ...options, id: 'a' }; return pick(all.id) }`,
			),
		))
})

describe('stays silent about null for a field that a library may leave out', () => {
	const plot = (field: string, use: string) => ({
		'src/app.ts': `import type { Plot } from 'plots'\nconst pick = (id: string | null | undefined) => id // ← id, id\n${use}`,
		'node_modules/plots/index.d.ts': `export type Plot = { ${field}: string }`,
		'node_modules/plots/package.json': `{ "name": "plots", "types": "index.d.ts" }`,
	})

	test.each([
		['read from the object', `export const visit = (plot: Plot) => pick(plot.id)`],
		['taken out of the object', `export const visit = ({ id }: Plot) => pick(id)`],
	])('when it is %s', (_, use) => expectSilencedBy(plot('id', use), plot('id?', use)))
})

test('stays silent about null in an argument that a library may leave out', () => {
	const read = (argument: string) => ({
		...app(
			NULLABLE,
			`import { read } from 'reader'\nread(id => pick(id ?? 'none'))\nread(id => id !== undefined && pick(id))`,
		),
		'node_modules/reader/index.d.ts': `export const read: (run: (${argument}: string) => void) => void`,
		'node_modules/reader/package.json': `{ "name": "reader", "types": "index.d.ts" }`,
	})

	return expectSilencedBy(read('id'), read('id?'))
})
