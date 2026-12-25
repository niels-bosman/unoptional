import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { findingsIn, namesOf } from './support/cli.ts'
import { expectSilencedBy, type Files, withFolder } from './support/workspace.ts'

const PICK = `export const pick = (id?: string) => id // ← id`
const BY_ALL = { 'src/main.ts': `import { pick } from './pick'\npick('a')`, 'src/pick.ts': PICK }

describe.each<{ flags: string[] }>([{ flags: [] }, { flags: ['--no-cache'] }])(
	'counts a caller with $flags',
	({ flags }) => {
		const withLinks = (files: Files, links: Record<string, string>) =>
			withFolder(files, async root => {
				for (const [link, target] of Object.entries(links)) {
					mkdirSync(dirname(join(root, link)), { recursive: true })
					symlinkSync(join(root, target), join(root, link), 'junction')
				}

				return namesOf(await findingsIn(root, flags))
			})

		test.each<[string, Files, Files]>([
			['in a folder with accents', BY_ALL, { 'src/crème brûlée/more.ts': `import { pick } from '../pick'\npick()` }],
			[
				'through a file with accents',
				BY_ALL,
				{ 'src/crème.ts': `export * from './pick'`, 'src/more.ts': `import { pick } from './crème'\npick()` },
			],
			[
				'that spells an accent in another way',
				BY_ALL,
				{
					'src/cre\u0300me.ts': `export * from './pick'`,
					'src/more.ts': `import { pick } from './cr\u00e8me'\npick()`,
				},
			],
			['that spells the name in another case', BY_ALL, { 'src/more.ts': `import { pick } from './Pick'\npick()` }],
			[
				'through a name with more than one extension',
				BY_ALL,
				{ 'src/a.b.ts': `export * from './pick'`, 'src/more.ts': `import { pick } from './a.b'\npick()` },
			],
			[
				'through a folder with the name of a file',
				BY_ALL,
				{ 'src/all/index.ts': `export * from '../pick'`, 'src/more.ts': `import { pick } from './all'\npick()` },
			],
		])('%s', (_, files, twist) => expectSilencedBy(files, twist, flags))

		const linked = (call: string) => ({
			...BY_ALL,
			'packages/shop/package.json': `{ "name": "shop", "private": true, "exports": "./index.ts" }`,
			'packages/shop/index.ts': `export * from '../../src/pick'`,
			'src/more.ts': `import { pick } from 'shop'\n${call}`,
		})

		test.each<{ call: string; found: string[] }>([
			{ call: `pick('b')`, found: ['src/pick.ts:1 id'] },
			{ call: `pick()`, found: [] },
		])('that writes $call through a linked package', async ({ call, found }) => {
			expect(await withLinks(linked(call), { 'node_modules/shop': 'packages/shop' })).toEqual(found)
		})

		test.each<{ call: string; found: string[] }>([
			{ call: `pick('b')`, found: ['src/pick.ts:1 id'] },
			{ call: `pick()`, found: [] },
		])('that writes $call next to a link that leads nowhere', async ({ call, found }) => {
			const files = {
				...BY_ALL,
				'src/all.ts': `export * from './pick'`,
				'src/more.ts': `import { pick } from './all'\n${call}`,
			}

			expect(await withLinks(files, { 'src/all': 'gone', 'src/all.d.ts': 'gone' })).toEqual(found)
		})
	},
)

test.each<[string, string, Files]>([
	['in another case', 'src/Pick.ts', { 'src/more.ts': `import { pick } from './Pick'\npick('b')` }],
	[
		'with an accent that is written in another way',
		'src/cr\u00e8me.ts',
		{ 'src/cre\u0300me.ts': `export * from './pick'`, 'src/more.ts': `import { pick } from './cr\u00e8me'\npick('b')` },
	],
])('knows whether the disk accepts a name %s', (_, name, twist) =>
	withFolder({ ...BY_ALL, ...twist }, async root => {
		const expected = existsSync(join(root, name)) ? ['src/pick.ts:1 id'] : []

		expect(namesOf(await findingsIn(root))).toEqual(expected)
		expect(namesOf(await findingsIn(root, ['--no-cache']))).toEqual(expected)
	}),
)
