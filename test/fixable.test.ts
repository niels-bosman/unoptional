import { describe, expect, test } from 'bun:test'
import { findingsIn, runCli } from './support/cli.ts'
import { main } from './support/fix.ts'
import { withFolder, type Files } from './support/workspace.ts'

const LINKED: Files = {
	'src/base.ts': 'export interface Box { size?: number }\nexport const show = (box: Box) => box.size\n',
	'src/named.ts': `import type { Box } from './base'\ninterface Named extends Box { name: string; size?: number }\nexport const show = (box: Named) => [box.name, box.size]\n`,
	'src/main.ts': `import { show } from './base'\nimport { show as showNamed } from './named'\nshow({ size: 1 })\nshowNamed({ name: 'a', size: 1 })\n`,
}
const ACCEPTED = { ...LINKED, 'unoptional-suppressions.json': '{ "src/named.ts": { "size": 1 } }' }
const UNSURE = {
	'node_modules/parser/package.json': '{ "name": "parser", "types": "index.d.ts" }',
	'node_modules/parser/index.d.ts': 'export declare const parse: () => { name: string }',
	...main(`import { parse } from 'parser'\nconst read = (name: string | null = null) => [name]\nread(parse().name)`),
}

const statusesIn = async (root: string, args: string[]) =>
	(await findingsIn(root, args)).map(({ advice, file, status }) => `${file} ${advice}: ${status}`)

describe('calls by hand what --fix cannot do, because it only works together with', () => {
	test.each<[string, Files, string[], string[]]>([
		['a warning', UNSURE, [], ['src/main.ts remove `| null`: manual', 'src/main.ts remove the default: warning']],
		['an accepted finding', ACCEPTED, [], ['src/base.ts remove the `?`: manual']],
		['a finding outside of what is named', LINKED, ['src/base.ts'], ['src/base.ts remove the `?`: manual']],
	])('%s', (_, files, args, expected) =>
		withFolder(files, async root => {
			expect((await statusesIn(root, args)).toSorted()).toEqual(expected)
			expect((await statusesIn(root, args)).toSorted(), 'from the cache').toEqual(expected)
			expect((await statusesIn(root, ['--fix', ...args])).toSorted(), 'with --fix').toEqual(expected)
		}),
	)
})

test('calls a finding fixable again when the other one is no longer left out', () =>
	withFolder(LINKED, async root => {
		const both = ['src/base.ts remove the `?`: fixable', 'src/named.ts remove the `?`: fixable']

		expect(await statusesIn(root, [])).toEqual(both)
		expect(await statusesIn(root, ['src/base.ts'])).toEqual(['src/base.ts remove the `?`: manual'])
		expect(await statusesIn(root, [])).toEqual(both)
		expect((await runCli(root, ['--fix'])).output).toContain('✔ Fixed 2 unnecessary optionals')
	}))
