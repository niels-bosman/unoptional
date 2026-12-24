import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy } from './support/workspace.ts'

describe('stays silent when TypeScript would reject the change', () => {
	const main = (code: string) => ({ 'src/main.ts': `${code}\nexport {}` })

	test.each<[string, string, string]>([
		[
			'because an optional parameter comes first',
			`const pad = (text: string, size?: number) => [text, size] // ← size\npad('a', 1)`,
			`const pad = (text?: string, size?: number) => [text, size]\npad(undefined, 1)`,
		],
		[
			'because an optional parameter that stays comes before a default without a type',
			`const pad = (text: string, size = 2) => [text, size] // ← size\npad('a', 1)`,
			`const pad = (text?: string, size = 2) => [text, size]\npad(undefined, 1)`,
		],
		[
			'because the type includes undefined and the default removes it',
			`const pad = (text: string, size: number = 2) => text.padEnd(size + 1) // ← size\npad('a', 1)`,
			`const pad = (text: string, size: number | undefined = 2) => text.padEnd(size + 1)\npad('a', 1)`,
		],
		[
			'because a variable with a looser type is passed',
			`type Box = { height?: number } // ← height\nconst area = (box: Box) => box.height\narea({ height: 1 })`,
			`type Box = { height?: number }\nconst area = (box: Box) => box.height\narea({ height: 1 })\nconst loose = (): { height?: number } => ({})\narea(loose())`,
		],
		[
			'because an instance of a class lacks it',
			`class Shelf { constructor(readonly boxes: Box[]) {} }\ntype Box = { height?: number } // ← height\nnew Shelf([{ height: 1 }])`,
			`class Crate {}\ntype Box = { height?: number }\nexport const boxes: Box[] = [{ height: 1 }, new Crate()]`,
		],
	])('%s', (_, before, after) => expectSilencedBy(main(before), main(after)))
})

test('stays silent when the default is the last use of an import, and TypeScript rejects unused ones', () =>
	expectSilencedBy(
		{
			'src/sizes.ts': `export const SMALL: number = 1`,
			'src/main.ts': `import { SMALL } from './sizes'\nconst pad = (text: string, size: number = SMALL) => text.padEnd(size) // ← size\npad('a', 1)`,
		},
		{ 'tsconfig.json': config({ noUnusedLocals: true }) },
	))

test('still finds something in a project with optional parameters in the comments of plain JavaScript', () =>
	expectMarked({
		'tsconfig.json': config({ allowJs: true }),
		'src/legacy.js': `/** @param {string} [value] @param {number} [width] */\nexport const fill = (value, width) => [value, width]`,
		'src/main.ts': `const pad = (text: string, size?: number) => [text, size] // ← size\npad('a', 1)\nexport {}`,
	}))

test('still finds something in a project that has type errors', () =>
	expectMarked({
		'src/broken.ts': `export const broken: number = 'text'\nmissing()`,
		'src/main.ts': `const pad = (text: string, size = 2) => text.padEnd(size) // ← size\npad('a', 1)\npad(3, 1)\nexport {}`,
	}))

test('makes two candidates required together when one depends on the other', () =>
	expectMarked({
		'src/main.ts': `type Outer = { size?: number } // ← size\ntype Inner = { size?: number } // ← size\nconst inner = (options: Inner) => options.size\nconst outer = (options: Outer) => inner(options)\nouter({ size: 1 })\ninner({ size: 2 })\nexport {}`,
	}))

test('drops one of two changes that only break the code together', () =>
	expectMarked({
		'src/types.ts': `export type Box = { width?: number } // ← width\nexport type Crate = { height?: number }\nexport type Lid = { depth?: number } // ← depth\nexport const box: Box = { width: 1 }\nexport const crate: Crate = { height: 1 }\nexport const lid: Lid = { depth: 1 }`,
		'src/use.ts': `import type { Box, Crate } from './types'\nexport const one: {} extends Box | Crate ? 1 : 2 = 1`,
	}))
