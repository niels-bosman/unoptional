import { describe, expect, test } from 'bun:test'
import { check, config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const inApp = (code: string) => ({ 'src/main.ts': `${code}\nexport {}` })

describe('stays silent about all that one piece of code lacks', () => {
	const SHELF = `const show = (box: Box) => box`

	test.each<[string, string, string]>([
		[
			'when an instance of a class lacks two fields',
			`type Box = { height?: number; width?: number } // ← height, width\n${SHELF}\nshow({ height: 1, width: 1 })`,
			`class Crate {}\ntype Box = { height?: number; width?: number }\n${SHELF}\nshow({ height: 1, width: 1 })\nshow(new Crate())`,
		],
		[
			'when two parts of an instance each lack a field',
			`type Lid = { size?: number } // ← size\ntype Base = { depth?: number } // ← depth\ntype Box = { lid: Lid; base: Base }\n${SHELF}\nshow({ lid: { size: 1 }, base: { depth: 1 } })`,
			`class Part {}\nclass Crate { lid = new Part(); base = new Part() }\ntype Lid = { size?: number }\ntype Base = { depth?: number }\ntype Box = { lid: Lid; base: Base }\n${SHELF}\nshow({ lid: { size: 1 }, base: { depth: 1 } })\nshow(new Crate())`,
		],
		[
			'when one field needs another one to be right first',
			`type Box = { height?: number } // ← height\ntype Lid = { size?: number } // ← size\n${SHELF}\nshow({ height: 1 })\nexport const lid: Lid = { size: 1 }`,
			`class Crate {}\ntype Box = { height?: number }\ntype Lid = { size?: number }\n${SHELF}\nshow({ height: 1 })\nshow(new Crate())\nexport const lid: Lid = { size: 1 }\nexport const lids: Lid[] = [new Crate()]`,
		],
	])('%s', (_, before, after) => expectSilencedBy(inApp(before), inApp(after)))
})

describe('stays silent when the change makes a comment about an error needless', () => {
	const box = (rest: string) =>
		inApp(
			`type Box = { size?: number }${rest.includes('@ts') ? '' : ' // ← size'}\nconst show = (box: Box) => box\n${rest}`,
		)
	const EXPECTED = '// @ts-expect-error'
	const NEXT = `export const next = (box: Box): number =>`

	test.each<[string, string, string]>([
		['above the code', `show({ size: 1 })`, `show({ size: 1 })\n${EXPECTED}\n${NEXT} box.size`],
		['inside the code', `show({ size: 1 })`, `show({ size: 1 })\n${NEXT}\n${EXPECTED}\nbox.size`],
		['inside the code before it', `show({ size: 1 })`, `show({ size: 1 ${EXPECTED}\n}); ${NEXT} box.size`],
	])('%s', (_, before, after) => expectSilencedBy(box(before), box(after)))
})

test('still finds something next to a comment about another error', () =>
	expectMarked(
		inApp(
			`type Box = { size?: number } // ← size\nconst show = (box: Box) => box\nshow({ size: 1 })\n// @ts-expect-error\nexport const wrong: number = 'a'`,
		),
	))

describe('when TypeScript rejects unused names', () => {
	const strict = { 'tsconfig.json': config({ noUnusedLocals: true, noUnusedParameters: true }) }

	test.each<[string, string]>([
		['null goes away', `const pick = (id: string | null) => id // ← id\nexport const name = pick('a')`],
		['undefined goes away', `const pick = (id: string | undefined) => id // ← id\nexport const name = pick('a')`],
		['a default without a name goes away', `const pick = (id = 'b') => id // ← id\nexport const name = pick('a')`],
		[
			'a default with a name that is still used goes away',
			`const NAME = 'b'\nconst pick = (id = NAME) => id // ← id\nexport const name = pick(NAME)`,
		],
	])('still reports it when %s', (_, code) => expectMarked({ ...strict, ...inApp(code) }))

	test.each<[string, string]>([
		[
			'the only use of a variable',
			`const NAME = 'b'\nconst pick = (id = NAME) => id // ← id\nexport const name = pick('a')`,
		],
		[
			'the only use of a parameter',
			`export const name = (other: string) => { const pick = (id = other) => id; return pick('a') } // ← id`,
		],
	])('stays silent when a default is %s', (_, code) => expectSilencedBy(inApp(code), strict))
})

describe('keeps the rest when an instance of a class lacks some fields', () => {
	const partsIn = async (files: Files, flags: string[] = []) => {
		const { findings } = await check(files, flags)

		return findings.map(({ line, advice, name }) => `${line} ${name}: ${advice}`).toSorted()
	}
	const CRATE = `class Crate {}\nconst show = (box: Box) => box`

	test.each<[string, string, string[]]>([
		[
			'and null is left over',
			`type Box = { height?: number | null; width?: number }\n${CRATE}\nshow({ height: 1, width: 1 })\nshow(new Crate())`,
			['1 height: remove `| null`'],
		],
		[
			'and another type has a field with the same name',
			`type Box = { height?: number; width?: number }\ntype Lid = { height?: number }\n${CRATE}\nshow({ height: 1, width: 1 })\nshow(new Crate())\nexport const lid: Lid = { height: 1 }`,
			['2 height: remove the `?`'],
		],
	])('%s', async (_, code, parts) => expect(await partsIn(inApp(code))).toEqual(parts))

	test('and only a test lacks them', async () => {
		const files = {
			'src/box.ts': `export type Box = { height?: number; width?: number }\nexport const show = (box: Box) => box\nshow({ height: 1, width: 1 })`,
			'src/box.test.ts': `import { show } from './box'\nclass Crate {}\nshow(new Crate())\nshow({ height: 1 })`,
		}

		expect(await partsIn(files)).toEqual([])
		expect(await partsIn(files, ['--tests'])).toEqual(['1 height: remove the `?`', '1 width: remove the `?`'])
	})
})

describe('knows that TypeScript wants optional parameters last', () => {
	const PADS = `const pad = (left?: number, right?: number, top?: number) => [left, right, top] // ← left, right, top\npad(1, 1, 1)`

	test.each<[string, string]>([
		['the first one', `${PADS}\npad(undefined, 1, 1)`],
		['the first one in a branch', `${PADS}\nexport const run = (left?: number) => pad(left, 1, 1)`],
	])('stays silent about the ones behind %s that stays optional', (_, code) =>
		expectSilencedBy(inApp(PADS), inApp(code)),
	)

	test.each<[string, string]>([
		['that stays', `const pad = (left?: number, right?: number) => [left, right] // ← left\npad(1)\npad(1, 1)`],
		[
			'behind a default that stays',
			`const pad = (left = 1, right?: number) => [left, right] // ← right\npad(undefined, 1)\npad(1, 1)`,
		],
		[
			'behind undefined that stays',
			`const pad = (left: number | undefined, right?: number) => [left, right] // ← right\npad(undefined, 1)\npad(1, 1)`,
		],
		[
			'in another function',
			`const pad = (left?: number, right?: number) => [left, right]\nconst box = (left?: number, right?: number) => [left, right] // ← left, right\npad(undefined, 1)\nbox(1, 1)`,
		],
	])('still reports one %s', (_, code) => expectMarked(inApp(code)))
})
