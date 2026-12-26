import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const app = (code: string, parameter = 'id?: string'): Files => ({
	'src/app.tsx': `const pick = (${parameter}) => id // ← id\ntype Shop = { id: string }\n${code}\nexport {}`,
})
const FORMS: Array<[string, string]> = [
	['?', 'id?: string'],
	['default', `id = 'a'`],
	['| null', 'id: string | null'],
]
const VISIT = `const visit = (id: string) => pick(id)\nvisit('a')`
const TAB = `export const Tab = ({ id }: Shop) => <i>{pick(id)}</i>\nexport const App = () => <Tab id="a" />`

describe('stays silent when the function in between has callers that nobody can see', () => {
	describe.each(FORMS)('and keeps the %s', (_, parameter) => {
		test.each<[string, Files]>([
			['in Svelte', { 'src/Tab.svelte': `<script lang="ts">\nimport { visit } from './app'\nvisit()\n</script>` }],
			['in Astro', { 'src/tab.astro': `---\nimport { visit } from './app'\nvisit()\n---` }],
			['in JavaScript', { 'src/tab.js': `import { visit } from './app'\nvisit()` }],
			['in a script with require', { 'scripts/tab.cjs': `const { visit } = require('../src/app')\nvisit()` }],
		])('%s', (_, caller) => expectSilencedBy(app(`${VISIT}\nexport { visit }`, parameter), caller))
	})

	test('for a field that it gets', () =>
		expectSilencedBy(app(`export const visit = (shop: Shop) => pick(shop.id)\nvisit({ id: 'a' })`), {
			'src/Tab.svelte': `<script lang="ts">\nimport { visit } from './app'\nvisit({})\n</script>`,
		}))

	test('for a component that JavaScript shows', () =>
		expectSilencedBy(app(TAB), { 'src/tab.jsx': `import { Tab } from './app'\nexport const Bad = () => <Tab />` }))

	test('for a method that JavaScript calls', () =>
		expectSilencedBy(app(`export class Tab { show(id: string) { pick(id) } }\nnew Tab().show('a')`), {
			'src/tab.js': `import { Tab } from './app'\nnew Tab().show()`,
		}))

	test('for a component that a story shows', () =>
		expectSilencedBy(app(TAB), {
			'src/tab.stories.tsx': `import { Tab } from './app'\nexport default { component: Tab }\nexport const Basic = { args: {} }`,
		}))

	test('for a file that TypeScript does not check', () =>
		expectSilencedBy(app(`${VISIT}\nexport { visit }`), {
			'src/tab.ts': `// @ts-nocheck\nimport { visit } from './app'\nvisit()`,
		}))
})

describe('stays silent when the function in between is given away', () => {
	test.each<[string, string]>([
		['to a table without types', `const table: Record<string, any> = { visit }\ntable.visit()`],
		['as a Function', `const run = (task: Function) => task()\nrun(visit)`],
		['to the window', `;(window as any).visit = visit`],
		['to a library that calls it with any', `declare const on: (run: (...all: any[]) => void) => void\non(visit)`],
		['with a cast', `;(visit as any)()`],
	])('%s', (_, code) => expectSilencedBy(app(VISIT), app(`${VISIT}\n${code}`)))

	test('as a class', () => {
		const tab = `class Tab { constructor(private readonly id: string) {} show() { pick(this.id) } }\nnew Tab('a').show()`

		return expectSilencedBy(app(tab), app(`${tab}\nconst all: Record<string, any> = { Tab }\nnew all.Tab().show()`))
	})
})

test('stays silent when nobody calls the function in between', () =>
	expectSilencedBy(
		app(`export const visit = (id: string) => pick(id)\nvisit('a')`),
		app(`export const visit = (id: string) => pick(id)`),
	))

describe('still reports it', () => {
	test.each<[string, Files]>([
		[
			'when the function is given to typed code',
			app(
				`declare const each: (run: (id: string) => void) => void\nconst visit = (id: string) => pick(id)\neach(visit)`,
			),
		],
		[
			'when JavaScript only uses something else',
			{ ...app(`${VISIT}\nexport { visit }\nexport const other = 1`), 'src/tab.js': `import { other } from './app'` },
		],
		[
			'when a class is only built on',
			app(
				`class Base { constructor(private readonly id: string) {} show() { pick(this.id) } }\nclass Tab extends Base {}\nnew Tab('a').show()`,
			),
		],
		[
			'when the function is only named in a text',
			{ ...app(`${VISIT}\nexport { visit }`), 'README.md': 'Call `visit` to see a shop.', 'tsconfig.json': config() },
		],
	])('%s', (_, files) => expectMarked(files))
})
