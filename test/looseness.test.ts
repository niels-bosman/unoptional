import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const FORM = `export type Form = { id: string; label?: string }`
const form = (code: string, mark = ' // ← label'): Files => ({
	'src/form.ts': `${FORM}${mark}\nexport const full: Form = { id: 'a', label: 'b' }\n${code}`,
})

describe('stays silent when a key that is not written out can set undefined', () => {
	const update = (value: string, body: string) =>
		form(
			`export const update = (form: Form, field: string, value: ${value}): Form => ${body}\ndeclare const given: ${value}\nupdate(full, 'id', given)`,
		)

	test.each<[string, string]>([
		['a computed key', `({ ...form, [field]: value })`],
		['a computed key in a variable', `{ const next = { ...form, [field]: value }; return next }`],
		['a computed key given to Object.assign', `Object.assign(form, { [field]: value })`],
	])('%s', (_, body) => expectSilencedBy(update('string', body), update('string | undefined', body)))

	const spread = (type: string) =>
		form(`declare const rest: Record<string, ${type}>\nexport const next: Form = { ...full, ...rest }`)

	test('a record that is spread', () => expectSilencedBy(spread('string'), spread('string | undefined')))

	test('but not when the name is set again after it', () =>
		expectMarked(form(`declare const rest: Record<string, any>\nexport const next = { ...full, ...rest, label: 'c' }`)))

	test('but not when the key can only be another one', () =>
		expectMarked(
			form(
				`const update = (form: Form, field: 'name' | 'size', value?: string): Form => ({ ...form, [field]: value })\nupdate(full, 'name')`,
			),
		))

	test('and reads an object with computed methods', () =>
		expectMarked(form(`const key: string = 'a'\nexport const all = { ...full, [key]() {}, get [key]() { return 1 } }`)))
})

describe('stays silent when TypeScript lost the type of what a record holds', () => {
	const all = (made: string) =>
		form(`export const all: Record<string, Form> = ${made}\nexport const show = () => Object.values(all)`)

	test.each<[string, string]>([
		['a record next to written keys', `{ a: full, ...Object.fromEntries(['b'].map(id => [id, { id }])) }`],
		['an object that reduce fills', `['a'].reduce((all, id) => ({ ...all, [id]: { id } }), {})`],
	])('%s', (_, made) => expectSilencedBy(all('{ a: full }'), all(made)))

	test('a record in a variable', () =>
		expectSilencedBy(
			form(`const some = { a: full }\nexport const all: Record<string, Form> = some`),
			form(
				`const some = { a: full, ...Object.fromEntries(['b'].map(id => [id, { id }])) }\nexport const all: Record<string, Form> = some`,
			),
		))

	test('but not when the record holds the same type', () =>
		expectMarked(
			form(
				`export const add = (all: Record<string, Form>): Record<string, Form> => ({ a: full, ...all })\nadd({ b: full })`,
			),
		))
})

describe('stays silent when a method is called with less than it asks for', () => {
	const LISTENER = `type Listener = { pick(form: { id: string }): void }\nconst use = (listener: Listener) => listener.pick({ id: 'a' })`

	test.each<[string, string]>([
		['a function', `use({ pick: (form: Form) => console.log(form.label) })`],
		['a method of an object', `use({ pick(form: Form) { console.log(form.label) } })`],
		[
			'a method of a class',
			`class Own implements Listener { pick(form: Form): void { console.log(form) } }\nuse(new Own())`,
		],
	])('%s', (_, code) => expectSilencedBy(form(`${LISTENER}\nuse({ pick: () => {} })`), form(`${LISTENER}\n${code}`)))

	test('a generic filled with any', () => {
		const layer = (type: string) =>
			form(
				`type Layer<T> = { create: (config: T) => void }\nconst layer: Layer<Form> = { create: config => console.log(config.label) }\nexport const all: Layer<${type}>[] = [layer]`,
			)
		return expectSilencedBy(layer('Form'), layer('any'))
	})
})

describe('stays silent when a function with a looser type changes what it gets', () => {
	const DELETE = 'delete form.label'

	test.each<[string, string, string, string]>([
		['deletes a field', '(form: { label?: string })', DELETE, 'Form = full'],
		['deletes a field of a generic', '<T extends { label?: string }>(form: T)', DELETE, 'Form = full'],
		['sets a field to undefined', '(form: { label?: string })', 'form.label = undefined', 'Form = full'],
		['adds an item', '(forms: { id: string }[])', `forms.push({ id: 'b' })`, 'Form[] = [full]'],
		[
			'adds to a record',
			'(forms: Record<string, { id: string }>)',
			`forms.b = { id: 'b' }`,
			'Record<string, Form> = { a: full }',
		],
	])('%s', (_, parameter, body, given) => {
		const files = (code: string) =>
			form(`const given: ${given}\nconst change = ${parameter} => { ${code} }\nchange(given)`)
		return expectSilencedBy(files('console.log(1)'), files(body))
	})
})

describe('stays silent about values that a form has not filled in yet', () => {
	const library = {
		'src/node_modules/react-hook-form/package.json': '{ "name": "react-hook-form", "types": "index.d.ts" }',
		'src/node_modules/react-hook-form/index.d.ts': `export type Field<T> = { value: T; name: string }\nexport declare const useForm: () => { watch: (name: string) => string; field: Field<string> }`,
	}
	const app = (code: string) => ({
		...library,
		'src/app.ts': `import { useForm } from 'react-hook-form'\nconst show = (id = 'a') => id // ← id\nconst { field, watch } = useForm()\n${code}`,
	})

	test.each<[string, string, string]>([
		['watch', 'show(field.name)', `show(watch('id'))`],
		['a field', 'show(field.name)', 'show(field.value)'],
		['a field that is taken apart', 'const { name } = field\nshow(name)', 'const { value } = field\nshow(value)'],
		[
			'a field in a parameter',
			'export const run = ({ name }: typeof field) => show(name)',
			'export const run = ({ value }: typeof field) => show(value)',
		],
	])('%s', (_, before, after) => expectSilencedBy(app(before), app(after)))
})
