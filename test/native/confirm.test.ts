import { test } from 'bun:test'
import { describeNative } from '../support/native.ts'
import { expectMarked } from '../support/workspace.ts'

const BOX = `export type Box = { size?: number } // ← size\nexport const box: Box = { size: 1 }`
const LOOSE = `type Crate = { size?: number }\nexport const crate: Crate = { size: 1 }\nconst loose: { size?: number } = Object.freeze({})\nexport const crates: Crate[] = [loose]`

describeNative('drops only the optional that TypeScript rejects', () => {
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
