import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const app = (code: string): Files => ({ 'src/app.ts': `${code}\nexport {}` })
const INNER = 'const inner = (size = 2) => size.toFixed() // ← size'
const PAD: Files = { 'src/pad.ts': 'export const pad = (size = 2) => size.toFixed() // ← size\npad(3)' }
const HANDED_ON: Files = { 'src/pad.ts': `${INNER}\nexport const pad = (size: number) => inner(size)\npad(3)` }
const GLOBAL: Files = {
	'src/pad.ts': 'function pad(size = 2) { return size.toFixed() } // ← size\npad(3)',
}
const GLOBAL_HANDED_ON: Files = {
	'src/pad.ts':
		'function inner(size = 2) { return size.toFixed() } // ← size\nfunction pad(size: number) { return inner(size) }\npad(3)',
}

describe('stays silent when a page calls it', () => {
	const inline = (code: string): Files => ({ 'index.html': `<h1>Shop</h1>\n<script type="module">${code}</script>` })
	const imported = inline(`\nimport { pad } from '/src/pad.ts'\npad()\n`)
	const bundled: Files = { 'index.html': '<script src="dist/shop.js"></script>\n<script>Shop.pad()</script>' }
	const clicked: Files = { 'index.html': '<script src="dist/pad.js"></script>\n<button onclick="pad()">Pad</button>' }

	test.each<[string, Files, Files]>([
		['in a script', PAD, imported],
		['in a script on one line', PAD, inline(`import { pad } from './src/pad.ts'; pad()`)],
		['through another function', HANDED_ON, imported],
		[
			'without a field',
			{
				'src/pad.ts': `type Box = { size?: number } // ← size\nexport const pad = (box: Box) => box.size\npad({ size: 1 })`,
			},
			inline(`import { pad } from './src/pad.ts'; pad({})`),
		],
		['with onclick', GLOBAL, clicked],
		['with onclick, through another function', GLOBAL_HANDED_ON, clicked],
		['from a bundle', PAD, bundled],
		['from a bundle, through another function', HANDED_ON, bundled],
	])('%s', (_, files, page) => expectSilencedBy(files, page))

	test('but not when the page only names it', () =>
		expectMarked({
			...PAD,
			'index.html': '<p class="pad">The size of the pad</p>\n<script src="dist/pad.js"></script>',
		}))
})

describe('stays silent when the function in between is put on the window', () => {
	const visit = `${INNER}\nconst pad = (size: number) => { inner(size) }\npad(3)`
	const typed = `declare global { interface Window { pad: (size: number) => void } var pad: (size: number) => void }`

	test.each<[string, string]>([
		['by name', 'window.pad = pad'],
		['as globalThis', 'globalThis.pad = pad'],
		['in a worker', 'self.pad = pad'],
		['where it is written', 'window.pad = (size: number) => { inner(size) }'],
		['with a cast', '(window as unknown as { pad: (size: number) => void }).pad = pad'],
		['with Object.assign', 'Object.assign(window, { pad })'],
		['inside an object', 'Object.assign(window, { shop: { pad: (size: number) => inner(size) } })'],
	])('%s', (_, code) => expectSilencedBy(app(`${visit}\n${typed}`), app(`${visit}\n${typed}\n;${code}`)))

	test('but not when it is put on an object of our own', () =>
		expectMarked(app(`${visit}\nconst shop: { pad: (size: number) => void } = { pad }\nshop.pad = pad\nshop.pad(1)`)))
})

describe('stays silent when markup can fill a class that is an element', () => {
	const SHARED = `${INNER}\nclass Base { render() {} }\nclass LitElement extends HTMLElement { render() {} }
class Shared extends LitElement {}\nconst Renamed = HTMLElement\nconst mix = <T,>(base: T) => base\ndeclare const Library: any`
	const box = (members: string, base: string) =>
		app(`${SHARED}\nclass Box ${base} { ${members} }\nexport const box = new Box()`)
	const FIELD = 'size = 1\nrender() { inner(this.size) }'

	test.each<[string, string]>([
		['through a field', FIELD],
		[
			'through a field that its constructor sets',
			'size: number\nconstructor() { super(); this.size = 1 }\nrender() { inner(this.size) }',
		],
		['through a setter', 'set size(size: number) { inner(size) }'],
		['through a method', 'resize(size: number) { inner(size) }\nstart() { this.resize(3) }'],
	])('%s', (_, members) => expectSilencedBy(box(members, 'extends Base'), box(members, 'extends LitElement')))

	test.each<[string, string]>([
		['through a class in between', 'Shared'],
		['under another name', 'Renamed'],
		['through a mixin', 'mix(LitElement)'],
		['of a library without types', 'Library'],
	])('%s', (_, base) => expectSilencedBy(box(FIELD, 'extends Base'), box(FIELD, `extends ${base}`)))

	test('without a field of an object', () => {
		const shop = (base: string) =>
			app(
				`type Shop = { id?: string } // ← id\nclass Base {}\nclass Box extends ${base} { shop: Shop = { id: 'a' }\nshow() { return this.shop.id } }\nexport const box = new Box()`,
			)

		return expectSilencedBy(shop('Base'), shop('HTMLElement'))
	})

	test.each<[string, string, string]>([
		['when the field is private', `private ${FIELD}`, 'extends LitElement'],
		['when the class only looks like one', FIELD, 'implements Pick<LitElement, "render">'],
	])('but not %s', (_, members, base) => expectMarked(box(members, base)))
})

describe('stays silent when a setting names the function that a platform calls', () => {
	const HANDLER: Files = {
		'src/handler.ts': `export const main = (event: object, size = 2) => [event, size] // ← size\nmain({}, 3)`,
	}

	test.each<[string, Files]>([
		['in YAML', { 'serverless.yml': 'functions:\n  hello:\n    handler: src/handler.main\n' }],
		['in JSON', { 'template.json': '{ "Handler": "handler.main" }' }],
		['in Terraform', { 'infra/main.tf': 'handler = "handler.main"' }],
		['in TypeScript', { 'infra/stack.ts': `export const options = { handler: 'src/handler.main' }` }],
	])('%s', (_, twist) => expectSilencedBy(HANDLER, twist))

	test('that hands on what it gets', () =>
		expectSilencedBy(HANDED_ON, { 'serverless.yml': 'functions:\n  pad:\n    handler: src/pad.pad\n' }))

	test('that gets a field', () =>
		expectSilencedBy(
			{
				'src/handler.ts': `type Event = { id?: string } // ← id\nconst main = (event: Event) => event.id\nmain({ id: 'a' })\nexport { main }`,
			},
			{ 'serverless.yml': 'functions:\n  hello:\n    handler: src/handler.main\n' },
		))

	test.each<[string, Files, string]>([
		['a word', HANDLER, 'name: main\nfile: src/handler.ts\n'],
		['another file', HANDLER, 'handler: src/other.main\n'],
		['a function that is not exported', HANDED_ON, 'handler: src/pad.inner\n'],
	])('but not when it only names %s', (_, files, text) => expectMarked({ ...files, 'serverless.yml': text }))
})

describe('stays silent when a test that TypeScript does not check leaves it out', () => {
	const call = (from: string) => `import { pad } from '${from}'\npad()`

	test.each<[string, Files]>([
		['in JavaScript', { 'src/pad.test.js': call('./pad') }],
		['in another folder', { 'test/pad.js': call('../src/pad') }],
		['in Cypress', { 'cypress/e2e/pad.cy.js': call('../../src/pad') }],
		['in Vue', { 'test/pad.vue': `<script setup>\n${call('../src/pad')}\n</script>` }],
	])('%s', (_, twist) => expectSilencedBy(PAD, twist))

	test('through another function', () => expectSilencedBy(HANDED_ON, { 'src/pad.test.js': call('./pad') }))

	test('but not when it is a sample for a test', () =>
		expectMarked({ ...PAD, 'tsconfig.json': config(), 'test/fixtures/pad.js': 'pad()' }))
})
