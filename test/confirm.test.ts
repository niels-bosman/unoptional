import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const BOX = `export type Box = { size?: number } // ← size\nexport const box: Box = { size: 1 }`
const LOOSE = `type Crate = { size?: number }\nexport const crate: Crate = { size: 1 }\nconst loose: { size?: number } = Object.freeze({})\nexport const crates: Crate[] = [loose]`

describe('drops only the optional that TypeScript rejects', () => {
	test('when another type has a field with the same name', () =>
		expectMarked({ 'src/box.ts': BOX, 'src/crate.ts': LOOSE }))

	test('when many types have a field with the same name', () =>
		expectMarked({
			...Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`src/box-${at}.ts`, BOX])),
			'src/crate.ts': LOOSE,
		}))

	test('when both types are in one file', () => expectMarked({ 'src/box.ts': `${BOX}\n${LOOSE}` }))

	test('when one file uses both types', () =>
		expectMarked({
			'src/box.ts': BOX,
			'src/crate.ts': `export type Crate = { size?: number }\nexport const crate: Crate = { size: 1 }`,
			'src/both.ts': `import type { Box } from './box'\nimport type { Crate } from './crate'\nconst loose = (): { size?: number } => ({})\nexport const boxes: Box[] = [{ size: 1 }]\nexport const crates: Crate[] = [loose()]`,
		}))

	test('when a parameter and a field have the same name', () =>
		expectMarked({
			'src/box.ts': BOX,
			'src/pad.ts': `const pad = (size?: number) => [size]\npad(1)\nexport const pads: Array<() => unknown> = [() => pad(...([] as [number?]))]`,
		}))
})

const LONG = (length: number) => `[${Array(length).fill('unknown').join()}]`

describe('does not hold an error against a field that only has the name', () => {
	test('when a change to another field causes it', () =>
		expectMarked({
			'src/box.ts': BOX,
			'src/crate.ts': `type Crate = { lid?: string }\nexport const crate: Crate = { lid: '' }\nexport const label: undefined extends Crate['lid'] ? object : { size: number } = {}`,
		}))

	test('when TypeScript gives it or not, depending on what it checked before', () =>
		expectMarked({
			'src/box.ts': BOX,
			'src/count.ts': `import type { Box } from './box'
type Count<T extends unknown[]> = T extends [unknown, ...infer Rest] ? [...Count<Rest>, unknown] : []
export const half: Count<${LONG(35)}>['length'] = 35
export const sizes = (value: Count<${LONG(70)}>['length'] extends 70 ? { size: number } : object) => [value.size, { size: 2 } satisfies Box]`,
		}))
})

test('sees a new error in a place that already had one', () =>
	expectSilencedBy(
		{
			'src/block.ts': `export type Block = { title: string; label?: string } // ← label\nexport const blocks: Block[] = [{ title: 'a', label: 'b' }]`,
		},
		{
			'src/other.ts': `import type { Block } from './block'\nconst extra: Record<string, { title: string }> = {}\nexport const others: Block[] = ['a'].map(slug => ({ slug, ...extra[slug] }))`,
		},
	))
