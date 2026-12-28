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

	test.failing('null that the type of a library does not mention', () => {
		const pick = (file: string) => ({
			...app(
				`import { file } from 'library'\nconst pick = (id: string | null) => id // ← id\nconst own = { type: 'a' }\npick(${file}.type)`,
			),
			...library('export const file: { type: string }'),
		})

		return expectSilencedBy(pick('own'), pick('file'))
	})

	test.failing('a function in a file that a setting names', () =>
		expectSilencedBy(
			{
				'api/hello.ts': `export default (id: string, size = 2) => [id, size] // ← size`,
				'src/app.ts': `import hello from '../api/hello'\nhello('a', 3)`,
			},
			{ 'vercel.json': '{ "functions": { "api/hello.ts": { "memory": 1024 } } }' },
		),
	)
})
