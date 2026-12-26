import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (code: string) => ({
	'src/app.tsx': `const pick = (id?: string) => id // ← id\ntype Shop = { id: string }\ndeclare const loose: unknown\n${code}\nexport {}`,
})
const isText = (check: string) =>
	app(`const isText = (value: unknown): value is string => ${check}\nif (isText(loose)) pick(loose)`)

describe('stays silent when our own guard lies', () => {
	test.each([
		['because it checks nothing', 'true'],
		['because it only checks for null', 'value !== null'],
		['because it lets undefined through', `value === undefined || typeof value === 'string'`],
	])('%s', (_, check) => expectSilencedBy(isText(`typeof value === 'string'`), isText(check)))
})

describe('still reports it after a check', () => {
	test.each([
		[
			'by a guard that takes out null',
			`const isShop = (one: Shop | null): one is Shop => one !== null\nconst all: Array<Shop | null> = [{ id: 'a' }]\nfor (const one of all) if (isShop(one)) pick(one.id)`,
		],
		[
			'by a guard on a list of names',
			`const NAMES: readonly unknown[] = ['a', 'b']\nconst isName = (value: unknown): value is 'a' | 'b' => typeof value === 'string' && NAMES.includes(value)\nif (isName(loose)) pick(loose)`,
		],
		['with typeof', `if (typeof loose === 'string') pick(loose)`],
		['of untyped data', `const row: { id?: string } = JSON.parse('')\nif (row.id) pick(row.id)`],
		[
			'that returns early',
			`const show = (row: { id?: string }) => { if (!row.id) return; pick(row.id) }\nshow(JSON.parse(''))`,
		],
		[
			'of a field that is taken out',
			`const show = ({ id }: { id?: string }) => { if (!id) return; pick(id) }\nshow(JSON.parse(''))`,
		],
	])('%s', (_, code) => expectMarked(app(code)))
})
