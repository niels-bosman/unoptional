import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

describe('reports a parameter that every caller supplies', () => {
	test.each<[string, string]>([
		[
			'a function declaration',
			`function pad(text: string, size?: number) { return [text, size] } // ← size\npad('a', 1)\npad('b', 2)`,
		],
		['an arrow function', `const pad = (text: string, size?: number) => [text, size] // ← size\npad('a', 1)`],
		[
			'a function expression',
			`const pad = function (text: string, size?: number) { return [text, size] } // ← size\npad('a', 1)`,
		],
		[
			'a default with a written type',
			`const pad = (text: string, size: number = 2) => [text, size] // ← size\npad('a', 1)`,
		],
		['a default without a written type', `const pad = (text: string, size = 2) => [text, size] // ← size\npad('a', 1)`],
		[
			'a destructured options object',
			`const show = ({ wide }: { wide: boolean } = { wide: true }) => wide // ← options\nshow({ wide: false })`,
		],
		['a constructor', `class Lamp { constructor(readonly watts?: number) {} } // ← watts\nnew Lamp(40)`],
		[
			'a private method',
			`class Lamp {\n\tprivate dim(level?: number) { return level } // ← level\n\ton() { return this.dim(3) }\n}\nnew Lamp().on()`,
		],
		[
			'a #private method',
			`class Lamp {\n\t#dim(level?: number) { return level } // ← level\n\ton() { return this.#dim(3) }\n}\nnew Lamp().on()`,
		],
		['null, which is a value', `const pick = (id?: string | null) => id // ← id\npick(null)`],
		[
			'a generic argument with a bound',
			`const pick = (id?: string) => id // ← id\nexport const twice = <T extends string>(id: T) => pick(id)\ntwice('a')`,
		],
		['an optional call', `const pick = (id?: string) => id // ← id\npick?.('a')`],
		[
			'arguments before a spread',
			`const join = (first?: string, ...rest: string[]) => [first, ...rest] // ← first\njoin('a', ...['b'])`,
		],
		[
			'a function checked with typeof',
			`const pick = (id?: string) => id // ← id\nexport type Pick2 = ReturnType<typeof pick>\npick('a')`,
		],
		[
			'a value narrowed before the call',
			`const pick = (id?: string) => id // ← id\nexport const run = (id?: string) => { if (id !== undefined) pick(id) }\nrun()\nrun('a')`,
		],
		[
			'a fallback that never returns',
			`const pick = (id?: string) => id // ← id\nconst fail = (): never => { throw 1 }\nexport const run = (id?: string) => pick(id ?? fail())\nrun()\nrun('a')`,
		],
		[
			'a fallback that is never needed',
			`const pick = (id?: string) => id // ← id\nexport const run = (id: { name: string }) => pick(id.name ?? undefined)`,
		],
		[
			'only the parameters that are always supplied',
			`const box = (a?: number, b?: number) => [a, b] // ← a\nbox(1)\nbox(1, 2)`,
		],
	])('%s', (_, source) => expectMarked({ 'src/main.ts': source }))

	test.each<[string, Files]>([
		['a renamed import', { 'src/main.ts': `import { pick as choose } from './pick'\nchoose('a')` }],
		['a default import under another name', { 'src/main.ts': `import choose from './pick'\nchoose('a')` }],
		['a namespace import', { 'src/main.ts': `import * as tools from './pick'\ntools.pick('a')` }],
		[
			'a renamed re-export',
			{
				'src/index.ts': `export { pick as choose } from './pick'`,
				'src/main.ts': `import { choose } from './index'\nchoose('a')`,
			},
		],
		[
			'a star re-export',
			{ 'src/index.ts': `export * from './pick'`, 'src/main.ts': `import { pick } from './index'\npick('a')` },
		],
		[
			'a namespace re-export',
			{
				'src/index.ts': `export * as tools from './pick'`,
				'src/main.ts': `import { tools } from './index'\ntools.pick('a')`,
			},
		],
	])('through %s', (_, files) =>
		expectMarked({ 'src/pick.ts': `export const pick = (id?: string) => id // ← id\nexport default pick`, ...files }),
	)
})

describe('stays silent about a parameter', () => {
	const pick = `export const pick = (id?: string) => id // ← id`
	const files = { 'src/pick.ts': pick, 'src/main.ts': `import { pick } from './pick'\npick('a')` }
	const after = (code: string) => ({ 'src/more.ts': `import { pick } from './pick'\n${code}` })

	test.each<[string, Files]>([
		['that one caller leaves out', after(`pick()`)],
		['that one caller passes as undefined', after(`pick(undefined)`)],
		['that may be undefined', after(`export const run = (id?: string) => pick(id)`)],
		['that may be undefined in one branch', after(`export const run = (on: boolean) => pick(on ? 'a' : undefined)`)],
		['that comes from any', after(`declare const loose: any\npick(loose)`)],
		['that is asserted with !', after(`export const run = (id?: string) => pick(id!)`)],
		['that is asserted with as', after(`export const run = (id?: string) => pick(id as string)`)],
		[
			'that is asserted with ! in one branch',
			after(`export const run = (on: boolean, id?: string) => pick(on ? id! : 'b')`),
		],
		[
			'that is asserted with as in one branch',
			after(`export const run = (on: boolean, id?: string) => pick(on ? 'b' : (id as string))`),
		],
		[
			'that falls back to an asserted value',
			after(`export const run = (name: string | null, id?: string) => pick(name ?? id!)`),
		],
		['that comes from an array index', after(`const ids = ['a']\npick(ids[0])`)],
		['that comes from a destructured array', after(`const [first] = ['a'].slice(1)\npick(first)`)],
		['that comes from a record', after(`declare const names: Record<string, string>\npick(names.ann)`)],
		[
			'that comes from an unbounded generic',
			after(`export const run = <T extends string | undefined>(id: T) => pick(id)`),
		],
		['that comes from a void function', after(`declare const log: () => void\npick(log() as undefined)`)],
		['that sits behind a spread', after(`const all: [string?] = []\npick(...all)`)],
		['of a function passed as a callback', after(`;['a'].map(id => id).forEach(pick)`)],
		['of a function stored in an object', after(`export const tools = { pick }`)],
		['of a function stored under another key', after(`export const tools = { choose: pick }`)],
		['of a function assigned to a variable', after(`export const choose = pick`)],
		['of a function returned from a function', after(`export const tools = () => ({ pick })`)],
		['of a function called with .call', after(`pick.call(null)`)],
		['of a function bound with .bind', after(`export const bound = pick.bind(null)`)],
		[
			'of a function used as a template tag',
			after(`export const tag = (pick as unknown as (s: TemplateStringsArray) => string)\`a\``),
		],
		['left out under a renamed import', { 'src/more.ts': `import { pick as choose } from './pick'\nchoose()` }],
		['left out through a namespace', { 'src/more.ts': `import * as tools from './pick'\ntools.pick()` }],
		[
			'left out after a renamed re-export',
			{
				'src/index.ts': `export { pick as choose } from './pick'`,
				'src/more.ts': `import { choose } from './index'\nchoose()`,
			},
		],
		[
			'left out after a chain of re-exports',
			{
				'src/a.ts': `export * from './pick'`,
				'src/b.ts': `export { pick as choose } from './a'`,
				'src/more.ts': `import { choose as go } from './b'\ngo()`,
			},
		],
		[
			'when the namespace is passed around',
			{ 'src/more.ts': `import * as tools from './pick'\nexport const all = Object.values(tools)` },
		],
		[
			'when the namespace is destructured',
			{ 'src/more.ts': `import * as tools from './pick'\nconst { pick: choose } = tools\nchoose()` },
		],
		[
			'when a re-exporting namespace is passed around',
			{
				'src/index.ts': `export * from './pick'`,
				'src/more.ts': `import * as tools from './index'\nexport const all = Object.values(tools)`,
			},
		],
		[
			'when the namespace is indexed',
			{ 'src/more.ts': `import * as tools from './pick'\nexport const run = (key: 'pick') => tools[key]()` },
		],
		[
			'when the module is imported dynamically',
			{ 'src/more.ts': `export const load = async () => { const { pick } = await import('./pick'); pick() }` },
		],
		['when a test leaves it out', { 'src/pick.test.ts': `import { pick } from './pick'\npick()` }],
		['when plain JavaScript uses the function', { 'src/legacy.js': `import { pick } from './pick'\npick()` }],
		[
			'when checked JavaScript uses the function',
			{
				'tsconfig.json': JSON.stringify({
					compilerOptions: {
						allowJs: true,
						checkJs: true,
						strict: true,
						module: 'esnext',
						moduleResolution: 'bundler',
						types: [],
						noEmit: true,
					},
				}),
				'src/legacy.js': `import { pick } from './pick'\npick()`,
			},
		],
		[
			'with an ignore comment above',
			{ 'src/pick.ts': `// unoptional-ignore: plugins call this without an id\n${pick.replace(/ \/\/.*/, '')}` },
		],
		['with an ignore comment behind it', { 'src/pick.ts': `${pick.replace(/ \/\/.*/, '')} // unoptional-ignore` }],
	])('%s', (_, twist) => expectSilencedBy(files, twist))

	test.each<[string, string]>([
		['of a function that nobody calls', `export const pick = (id?: string) => id`],
		[
			'of a function that only calls itself',
			`export const count = (left?: number): number => (left ? count(left - 1) : count(3))`,
		],
		[
			'of an overloaded function',
			`function pick(): string\nfunction pick(id: string): string\nfunction pick(id?: string) { return id ?? '' }\npick('a')`,
		],
		[
			'of a function with a written type',
			`type Pick2 = (id?: string) => unknown\nexport const pick: Pick2 = (id?: string) => id\npick('a')`,
		],
		['of a variable that can be replaced', `let pick = (id?: string) => id\npick('a')\npick = () => undefined`],
		['of a public method', `class Lamp { dim(level?: number) { return level } }\nnew Lamp().dim(1)`],
		['of a declared function', `declare function pick(id?: string): void\npick('a')`],
		['of a function with a this parameter', `function pick(this: void, id?: string) { return id }\npick('a')`],
		[
			'of a class that creates itself',
			`class Lamp { constructor(readonly watts?: number) {} static make() { return new this() } }\nnew Lamp(1)\nLamp.make()`,
		],
		[
			'of a class that another class extends',
			`class Lamp { constructor(readonly watts?: number) {} }\nclass Spot extends Lamp {}\nnew Lamp(1)\nnew Spot()`,
		],
		[
			'of a class passed as a value',
			`class Lamp { constructor(readonly watts?: number) {} }\nconst make = (type: new () => Lamp) => new type()\nnew Lamp(1)\nmake(Lamp)`,
		],
		[
			'of a decorated class',
			`const service = (type: unknown, _: unknown) => void type\n@service\nclass Lamp { constructor(readonly watts?: number) {} }\nnew Lamp(1)`,
		],
		['that a parameter before it needs to skip', `const box = (a?: number, b?: number) => [a, b]\nbox(undefined, 1)`],
	])('%s', (_, source) => expectMarked({ 'src/main.ts': source }))

	test('that only tests supply', () =>
		expectMarked({
			'src/pick.ts': `export const pick = (id?: string) => id`,
			'src/pick.test.ts': `import { pick } from './pick'\npick('a')`,
		}))
})

test('a test that mocks a function does not hide its callers', () =>
	expectMarked({
		'src/pick.ts': `export const pick = (id?: string) => id // ← id`,
		'src/main.ts': `import { pick } from './pick'\npick('a')`,
		'src/pick.test.ts': `import { pick } from './pick'\ndeclare const mocked: <T>(value: T) => T\nmocked(pick)`,
	}))
