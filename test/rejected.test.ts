import { describe, expect, test } from 'bun:test'
import { check, expectSilencedBy, type Files } from './support/workspace.ts'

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
		expect(await partsIn(files, ['--tests'])).toEqual(['1 width: remove the `?`'])
	})
})
