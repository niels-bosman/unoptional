import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runCli } from './support/cli.ts'
import { fixAndExpectNothingLeft, main, shownIn } from './support/fix.ts'
import { withFolder } from './support/workspace.ts'

test('counts the checks, also in JSON', async () => {
	const files = main(`const f = (a?: string, b?: string) => [a ?? 1, b ?? 2]\nf('', '')`)
	const [{ output }, { output: json }] = await Promise.all([
		fixAndExpectNothingLeft(files),
		fixAndExpectNothingLeft(files, ['--json']),
	])

	expect(output).toBe(`✔ Fixed 2 unnecessary optionals in 1 file.
✔ Removed 2 useless checks.
Checked 1 file in 0.1s.
`)
	expect(JSON.parse(json)).toMatchObject({ checksLeft: [], summary: { checksRemoved: 2, fixed: 2 } })
})

test('shows the right place after later changes in the same file', async () => {
	const { fixed, output } = await fixAndExpectNothingLeft(
		main(
			`const inner = (a?: string) => {\n\tif (a === undefined) {\n\t\treturn ''\n\t}\n\n\treturn a\n}\nconst outer = (a?: string, b?: string) => ['é', inner(a), b /* why */ ?? 1]\nouter('', '')`,
		),
	)

	expect(shownIn(String(fixed['src/main.ts']), output)).toEqual([`b /* why */ ?? 1]`])
	expect(output).toContain('✔ Removed 1 useless check.\n⚠ 1 useless check left\n')
})

test('changes only the files and folders that it is asked to fix', async () => {
	const files = {
		'src/a/f.ts': `export type Given = { a?: string }\nexport const f = (given: Given) => given.a ?? 1\nf({ a: '' })`,
		'src/b/g.ts': `import type { Given } from '../a/f'\nexport const g = (given: Given) => given.a ?? 2\ng({ a: '' })`,
	}
	const { fixed, output } = await fixAndExpectNothingLeft(files, ['src/a'])

	expect(fixed).toEqual({ ...files, 'src/a/f.ts': files['src/a/f.ts'].replace('a?:', 'a:').replace(' ?? 1', '') })
	expect(output).toContain('⚠ 1 useless check left')
	expect(output).toContain('  src/b/g.ts:2:36\n')
})

test('removes nothing without --fix', async () => {
	const files = main(`const f = (a?: string) => a ?? 'b'\nf('')`)

	await withFolder(files, async root => {
		const { output } = await runCli(root)

		expect(output).toContain('Run with --fix to make it required, and remove the checks that this makes useless.')
		expect(readFileSync(join(root, 'src/main.ts'), 'utf8')).toBe(files['src/main.ts'])
	})
})
