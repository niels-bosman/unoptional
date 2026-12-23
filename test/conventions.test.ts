import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')

const lint = async (code: string) => {
	const folder = mkdtempSync(join(tmpdir(), 'unoptional-lint-'))
	const file = join(folder, 'example.ts')

	try {
		writeFileSync(file, code)
		const command = [join(root, 'node_modules/.bin/oxlint'), '-c', join(root, '.oxlintrc.json'), file]
		const { exited, stdout } = Bun.spawn(command, { cwd: root, stdout: 'pipe' })

		return { code: await exited, output: await new Response(stdout).text() }
	} finally {
		rmSync(folder, { recursive: true })
	}
}

test.each<[string, string, string]>([
	['a comment', `// why\nexport const one = 1\n`, 'no-comments'],
	['a doc comment', `/** Why. */\nexport const one = 1\n`, 'no-comments'],
	['the value undefined', `export const nothing = [undefined]\n`, 'no-undefined'],
	['the type undefined', `export type Size = number | undefined\n`, 'no-undefined-type'],
	['an optional parameter', `export const pad = (size?: number) => [size]\n`, 'no-optional'],
	['an optional field', `export type Box = { size?: number }\n`, 'no-optional'],
	['a cast', `export const size = JSON.parse('1') as number\n`, 'consistent-type-assertions'],
	['a non-null assertion', `export const first = (sizes: number[]) => sizes[0]!\n`, 'no-non-null-assertion'],
	[
		'a question to TypeScript outside src/compiler',
		`import type { Type } from 'typescript/sync'\nexport const idOf = ({ id }: Type) => id\n`,
		'only-compiler-asks',
	],
	['any', `export const show = (value: any) => String(value)\n`, 'no-explicit-any'],
])('rejects %s', async (_, code, rule) => {
	const { code: exitCode, output } = await lint(code)

	expect(output).toContain(rule)
	expect(exitCode).toBe(1)
})

test('accepts clean code, optional chaining and a shebang', async () => {
	const code = `#!/usr/bin/env node\nexport const lengths = (names: string[][]) => names.map(name => name[0]?.length ?? 0)\n`

	expect((await lint(code)).code).toBe(0)
})
