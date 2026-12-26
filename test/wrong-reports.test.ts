import { describe, expect, test } from 'bun:test'
import { check, expectSilencedBy, type Files } from './support/workspace.ts'

const app = (code: string): Files => ({ 'src/app.tsx': `${code}\nexport {}` })
const library = (types: string): Files => ({
	'node_modules/library/index.d.ts': types,
	'node_modules/library/package.json': '{ "name": "library", "types": "index.d.ts" }',
})

const PICK = 'const pick = (id?: string) => id // ← id'

describe('still reports by mistake', () => {
	test.failing('a value of a package that another function expects to be missing', async () => {
		const { findings } = await check({
			...library('export declare const page: { url: string }'),
			...app(
				`import { page } from 'library'\nconst hostOf = (url?: string) => url?.split('/')[2]\nconst open = (url?: string) => hostOf(url)\nopen(page.url)\nhostOf()`,
			),
		})

		expect(findings).toMatchObject([{ name: 'url', status: 'warning' }])
	})

	const BOXES = `${PICK}\ntype Shop = { id: string }\nconst visit = (shop: Shop) => pick(shop.id)\ntype Box = { id: string; size: number }`

	test.failing('a field from any, in an object that goes in under another type', () => {
		const show = (id: string) => app(`${BOXES}\nconst box: Box = { id: ${id}, size: 1 }\nvisit(box)`)

		return expectSilencedBy(show(`'a'`), show(`JSON.parse('')`))
	})

	test.failing('untyped data that goes in under a third type', () => {
		const show = (bags: string) =>
			app(
				`${BOXES}\ntype Bag = { id: string; size: number; age: number }\nconst step = (box: Box) => visit(box)\nconst bags: Bag[] = ${bags}\nbags.forEach(bag => step(bag))`,
			)

		return expectSilencedBy(show(`[{ id: 'a', size: 1, age: 1 }]`), show(`JSON.parse('')`))
	})

	test.failing('null in an argument that a library may leave out', () => {
		const read = (argument: string) => ({
			...app(
				`import { read } from 'library'\nconst show = (id: string | null | undefined) => id // ← id, id\nread(id => show(id))`,
			),
			...library(`export const read: (run: (${argument}: string) => void) => void`),
		})

		return expectSilencedBy(read('id'), read('id?'))
	})

	test.failing('null that the type of a library does not mention', () => {
		const pick = (file: string) => ({
			...app(
				`import { file } from 'library'\nconst pick = (id: string | null) => id // ← id\nconst own = { type: 'a' }\npick(${file}.type)`,
			),
			...library('export const file: { type: string }'),
		})

		return expectSilencedBy(pick('own'), pick('file'))
	})

	test.failing('null from a library that gives our callback a never', () => {
		const visit = (node: string) => ({
			...app(
				`import { visit } from 'library'\ntype Node = { name: string | null } // ← name\nexport const added: Node = { name: 'a' }\nvisit((node: Node) => node.name)`,
			),
			...library(`export const visit: (run: (node: ${node}) => void) => void`),
		})

		return expectSilencedBy(visit('{ name: string }'), visit('never'))
	})

	test.failing('an object in a variable, on a line with an ignored type error', () => {
		const show = (comment: string, size: string) =>
			app(
				`const show = (shop: { id?: string }, size: number) => [shop.id, size] // ← id\nshow({ id: 'a' }, 1)\nconst none: { size?: number } = {}\n${comment}\nshow(${size})`,
			)

		return expectSilencedBy(show('', `{ id: 'b' }, 2`), show('// @ts-ignore', `none, '2'`))
	})
})
