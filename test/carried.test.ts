import { describe, expect, test } from 'bun:test'
import { check, expectSilencedBy, type Files } from './support/workspace.ts'

describe('stays silent about null that untyped data brings', () => {
	const files = {
		'src/pick.ts': `export const pick = (id?: string | null) => id // ← id`,
		'src/shop.ts': `export type Shop = { id?: string; name: string }\nexport type Street = { shop?: Shop }`,
		'src/main.ts': `import { pick } from './pick'\nimport type { Shop } from './shop'\npick('a')\npick()\nexport const run = (shop: Shop) => pick(shop.id)\nrun({ id: 'a', name: 'b' })\nrun({ name: 'b' })`,
	}
	const after = (code: string) => ({
		'src/more.ts': `import { run } from './main'\nimport type { Shop, Street } from './shop'\ndeclare const loose: any\n${code}`,
	})

	test.each<[string, Files]>([
		['through an optional field', after(`run({ id: loose, name: 'b' })`)],
		['through an optional field that is set later', after(`export const fill = (shop: Shop) => { shop.id = loose }`)],
		['through an optional field that a spread sets', after(`run({ name: 'b', ...loose })`)],
		[
			'through an optional field in another one',
			after(
				`const walk = ({ shop }: Street) => { if (shop) run(shop) }\nwalk({})\nwalk({ shop: { id: loose, name: 'b' } })`,
			),
		],
		[
			'through an optional parameter',
			after(`const open = (id?: string) => run({ id, name: 'b' })\nopen()\nopen(loose)`),
		],
		[
			'through a field, a parameter and a variable',
			after(
				`const copy = (id?: string) => { const next = id; return run({ id: next, name: 'b' }) }\nconst open = (shop: Shop) => copy(shop.id)\nopen({ name: 'b' })\nopen({ id: loose, name: 'b' })`,
			),
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))
})

describe('keeps the parts of one declaration apart', () => {
	const after = (code: string) => ({
		'src/pick.ts': `export const pick = (id?: string | null) => id\npick('a')`,
		'src/main.ts': `import { pick } from './pick'\nexport type Shop = { id: string; name: string }\nexport const run = (shop: Shop) => pick(shop.id)\nrun({ id: 'a', name: 'b' })\n${code}`,
	})
	const partsIn = async (files: Files, flags: string[] = []) => {
		const { findings } = await check(files, flags)

		return findings.map(({ advice, name, status }) => `${status} ${name}: ${advice}`).toSorted()
	}

	test.each<[string, Files, string[]]>([
		['when nothing is hidden', after(``), ['fixable id: remove `| null`', 'fixable id: remove the `?`']],
		['when a cast hides a missing value', after(`run({ name: 'b' } as Shop)`), []],
		[
			'when a value is deleted',
			after(`const clear = (shop: Shop) => { delete (shop as { id?: string }).id }\nclear({ id: 'a', name: 'b' })`),
			['fixable id: remove `| null`'],
		],
		[
			'when a cast hides null',
			after(`declare const load: () => string | null\nrun({ id: load() as string, name: 'b' })`),
			['fixable id: remove the `?`'],
		],
	])('%s', async (_, files, parts) => expect(await partsIn(files)).toEqual(parts))

	test('when only a test needs one of them', async () => {
		const files = { ...after(``), 'src/pick.test.ts': `import { pick } from './pick'\npick(null)` }

		expect(await partsIn(files)).toEqual(['fixable id: remove the `?`'])
		expect(await partsIn(files, ['--tests'])).toEqual(['fixable id: remove the `?`', 'warning id: remove `| null`'])
	})
})
