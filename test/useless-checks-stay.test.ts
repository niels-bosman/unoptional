import { describe, expect, test } from 'bun:test'
import { fixAndExpectNothingLeft, main, shownIn } from './support/fix.ts'
import { config, type Files } from './support/workspace.ts'

const BOX = `type Box = { label: string }\nconst box: Box = { label: 'a' }\n`

const required = (code: string) => code.replace(/\?(?=:)| \| (null|undefined)/, '')

const expectKept = async (code: string, shown: string[], files: Files = {}) => {
	const before = `${code}\nexport {}`
	const { fixed, output } = await fixAndExpectNothingLeft({ ...files, 'src/main.tsx': before })
	const places = shownIn(String(fixed['src/main.tsx']), output)

	expect(fixed['src/main.tsx']).toBe(required(before))
	expect(places.map((place, at) => place.slice(0, shown[at]?.length))).toEqual(shown)
	expect(output).not.toContain('Removed')
}

describe('keeps a truthiness check of a value that can be falsy', () => {
	test.each<[string, string, string]>([
		['a string', 'string', `''`],
		['a number', 'number', '0'],
		['a boolean', 'boolean', 'false'],
		['a bigint', 'bigint', '0n'],
		['one of a few names, with an empty one', `'' | 'x'`, `''`],
		['one of a few numbers, with a zero', '0 | 1', '0'],
		['a branded string', `string & { brand?: 'id' }`, `''`],
		['a string with a pattern', '`${string}`', '``'],
		['anything but null', '{}', `''`],
		['whatever has a length', '{ length: number }', `''`],
		['a text or an object', 'string | { b: 1 }', `''`],
		['an enum with an empty name', 'Name', 'Name.None'],
		['an enum with a zero', 'Size', 'Size.None'],
	])('%s', async (_, type, value) => {
		await expectKept(
			`enum Name { None = '', A = 'a' }\nenum Size { None, One }\nconst f = (a?: ${type}) => {\n\tif (!a) return [a || 1, a ? 1 : 2, a && 1, Name, Size]\n\treturn 3\n}\nf(${value})`,
			[],
		)
	})

	test('one that other code narrows', async () => {
		await expectKept(
			`const f = (a?: boolean) => {\n\tif (a === false) return 1\n\treturn a ? 2 : 3\n}\nf(true)\nf(false)`,
			[],
		)
	})

	test('a type parameter', async () => {
		await expectKept(`const f = <T extends string | object>(a?: T) => (a ? 1 : 2)\nf('')\nf({})`, [])
	})
})

describe('keeps a check of something else', () => {
	test.each<[string, string]>([
		['null, when only undefined went away', `const f = (a?: string | null) => a ?? 'b'\nf('')\nf(null)`],
		[
			'a copy',
			`${BOX}const f = (a?: Box) => {\n\tlet b: Box | undefined = a\n\tif (Math.random() > 1) b = undefined\n\treturn b?.label\n}\nf(box)`,
		],
		[
			'a value that is set again',
			`${BOX}const f = (a?: Box) => {\n\tfor (let at = 0; at < 2; at += 1) {\n\t\tif (!a) return 1\n\t\ta = JSON.parse('null')\n\t}\n\treturn 2\n}\nf(box)`,
		],
		[
			'a field of one of two types',
			`type A = { kind: 'a'; b?: number }\ntype B = { kind: 'b'; b?: number }\nconst f = (given: A | B) => given.b ?? 1\nf({ kind: 'a', b: 1 })\nf({ kind: 'b' })`,
		],
		[
			'a field of a type made from another',
			`type Given = { a?: number }\nconst f = (given: Given) => given.a\nconst g = (given: Partial<Given>) => given.a ?? 1\nf({ a: 1 })\ng({})`,
		],
		['a value that was never optional', `const f = (a?: string) => a\nconst g = (b: string) => b ?? 'c'\nf('')\ng('')`],
		[
			'a parameter property that a base class can read too early',
			`class Base { constructor() { this.show() } show() {} }\nclass Tab extends Base {\n\tconstructor(private readonly a?: string) { super() }\n\tshow() { console.log(this.a ?? 'b') }\n}\nnew Tab('')`,
		],
	])('%s', async (_, code) => {
		await expectKept(code, [])
	})
})

describe('keeps a useless check that is not safe to remove, and shows where it is', () => {
	test.each<[string, string, string]>([
		['a comment inside', `const f = (a?: string) => a /* why */ ?? 'b'\nf('')`, `a /* why */ ?? 'b'`],
		[
			'a comment above',
			`const f = (a?: string) => {\n\t// Nothing to do.\n\tif (a === undefined) return 1\n\treturn 2\n}\nf('')`,
			'if (a === undefined) return 1',
		],
		[
			'something else that runs first',
			`const save = () => true\nconst f = (a?: string) => (save() || a !== undefined ? 1 : 2)\nf('')`,
			'a !== undefined ? 1 : 2',
		],
		['the answer as a value', `const f = (a?: string) => ({ has: a !== undefined })\nf('')`, 'a !== undefined'],
		[
			'a fallback that is stored',
			`type Given = { a?: string }\nconst f = (given: Given) => { given.a ??= 'b' }\nf({ a: '' })`,
			`given.a ??= 'b'`,
		],
		[
			'code after a branch that always returns',
			`const f = (a?: string) => {\n\tif (a !== undefined) {\n\t\treturn a\n\t}\n\treturn ''\n}\nf('')`,
			'if (a !== undefined) {',
		],
		[
			'a name that means something else outside the block',
			`const b = 1\nconst f = (a?: string) => {\n\tif (a !== undefined) {\n\t\tconst b = a\n\t\tconsole.log(b)\n\t}\n\treturn () => b\n}\nf('')`,
			'if (a !== undefined) {',
		],
		[
			'a resource that would be closed later',
			`declare const open: () => Disposable\nconst f = (a?: string) => {\n\tif (a !== undefined) {\n\t\tusing file = open()\n\t\tconsole.log(file)\n\t}\n\tconsole.log(1)\n}\nf('')`,
			'if (a !== undefined) {',
		],
		[
			'an object where a block would start',
			`${BOX}const f = (a?: Box) => a && { label: a.label }\nf(box)`,
			'a && { label: a.label }',
		],
		[
			'a line that would join the one above',
			`${BOX}const f = (a?: Box) => {\n\tconst b = box\n\ta && (b.label = '')\n}\nf(box)`,
			`a && (b.label = '')`,
		],
		[
			'a function that would get another this',
			`type Given = { run?: () => void }\nconst f = (given: Given) => { (given.run ?? console.log)() }\nf({ run: () => {} })`,
			'given.run ?? console.log',
		],
		[
			'the only statement',
			`const f = (a?: string) => {\n\tif (!(a !== undefined)) return\n}\nf('')`,
			'if (!(a !== undefined)) return',
		],
	])('%s', async (_, code, shown) => {
		await expectKept(code, [shown])
	})

	test('an import that TypeScript would call unused', async () => {
		await expectKept(`import { b } from './b'\nconst f = (a?: string) => a ?? b\nf('')`, ['a ?? b'], {
			'src/b.ts': `export const b = 'b'`,
			'tsconfig.json': config({ noUnusedLocals: true }),
		})
	})

	test('a value that only a test leaves out, behind a cast', async () => {
		await expectKept(
			`const f = (a?: string) => a ?? 'b'\nexport type Log = { id: string }\nexport const show = (log: Log) => f(log.id)\nshow({ id: '' })`,
			[`a ?? 'b'`],
			{ 'src/main.test.ts': `import { show, type Log } from './main'\nshow({} as Log)` },
		)
	})

	test('null that only a test passes, behind a cast', async () => {
		await expectKept(
			`const f = (a: string | null) => a ?? 'b'\nexport type Log = { id: string }\nexport const show = (log: Log) => f(log.id)\nshow({ id: '' })`,
			[`a ?? 'b'`],
			{ 'src/main.test.ts': `import { show, type Log } from './main'\nshow({ id: null as unknown as string })` },
		)
	})
})

describe('goes no further than the value itself', () => {
	test.each<[string, string, string, string[]]>([
		[
			'a field that is still optional',
			`type User = { name?: string }\nconst f = (a?: User) => a?.name ?? 'b'\nf({ name: '' })\nf({})`,
			`type User = { name?: string }\nconst f = (a: User) => a.name ?? 'b'\nf({ name: '' })\nf({})`,
			[],
		],
		[
			'a field that the type calls always there',
			`type User = { name: string }\nconst f = (a?: User) => a?.name ?? 'b'\nf({ name: '' })`,
			`type User = { name: string }\nconst f = (a: User) => a.name ?? 'b'\nf({ name: '' })`,
			[`a.name ?? 'b'`],
		],
	])('%s', async (_, before, after, shown) => {
		const { fixed, output } = await fixAndExpectNothingLeft(main(before))

		expect(fixed).toEqual(main(after))
		expect(shownIn(after, output)).toEqual(shown)
	})
})

describe('keeps a check when only a package says that the value is there, for a check of', () => {
	const parser: Files = {
		'node_modules/parser/package.json': '{ "name": "parser", "types": "index.d.ts" }',
		'node_modules/parser/index.d.ts':
			'export interface Hash { pairs: string[] }\nexport declare const parse: () => { hash: Hash }',
	}

	test.each<[string, string, string]>([
		['undefined', 'Hash | undefined', 'hash === undefined'],
		['undefined, after something else', 'Hash | undefined', 'ready && hash'],
		['null, after something else', 'Hash | null', 'ready && hash'],
		['undefined, when the type says null', 'Hash | null', 'hash === undefined'],
		['null, when the type says undefined', 'Hash | undefined', 'hash === null'],
	])('%s', async (_, type, asked) => {
		const code = `import { parse, type Hash } from 'parser'\ndeclare const ready: boolean\nconst read = (hash: ${type}) => (${asked} ? 1 : [ready, hash])\nread(parse().hash)\nexport {}`
		const { fixed, output } = await fixAndExpectNothingLeft({ ...parser, 'src/main.ts': code })

		expect(fixed['src/main.ts']).toContain(asked)
		expect(output).not.toContain('Removed')
	})
})
