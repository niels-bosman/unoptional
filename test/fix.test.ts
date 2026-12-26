import { expect, describe, test } from 'bun:test'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { findingsIn, runCli } from './support/cli.ts'
import { config, linkDependencies, withFolder, type Files } from './support/workspace.ts'

const fixAndExpectNothingLeft = (files: Files, args: string[] = []) =>
	withFolder(files, async root => {
		const read = () =>
			Object.fromEntries(Object.keys(files).map(file => [file, readFileSync(join(root, file), 'utf8')]))
		const { code, errors, output } = await runCli(root, ['--fix', ...args])
		const fixed = read()

		await runCli(root, ['--fix', ...args])
		expect(read(), 'after a second run').toEqual(fixed)

		return { code, errors, fixed, output }
	})

const main = (code: string) => ({ 'src/main.ts': `${code}\nexport {}` })

describe('makes required', () => {
	test.each<[string, string, string]>([
		[
			'a parameter',
			`const pad = (text: string, size?: number) => [text, size]\npad('a', 1)`,
			`const pad = (text: string, size: number) => [text, size]\npad('a', 1)`,
		],
		[
			'a field',
			`type Box = { height?: number }\nconst area = (box: Box) => box.height\narea({ height: 1 })`,
			`type Box = { height: number }\nconst area = (box: Box) => box.height\narea({ height: 1 })`,
		],
		[
			'a readonly parameter property',
			`class Box { constructor(private readonly size?: number) {}; get = () => this.size }\nnew Box(1).get()`,
			`class Box { constructor(private readonly size: number) {}; get = () => this.size }\nnew Box(1).get()`,
		],
		[
			'a default with a written type',
			`const pad = (text: string, size: number = 2) => text.padEnd(size)\npad('a', 1)`,
			`const pad = (text: string, size: number) => text.padEnd(size)\npad('a', 1)`,
		],
		[
			'defaults whose type is plain to see',
			`function run(a = 1, b = -1, c = 'c', d = \`d\`, e = false) { return [a, b, c, d, e] }\nrun(1, 2, '', '', true)`,
			`function run(a: number, b: number, c: string, d: string, e: boolean) { return [a, b, c, d, e] }\nrun(1, 2, '', '', true)`,
		],
		[
			'a default over several lines',
			`const pad = (\n\ttext: string,\n\toptions: { size: number } = {\n\t\tsize: 2, // wide\n\t},\n) => text.padEnd(options.size)\npad('a', { size: 1 })`,
			`const pad = (\n\ttext: string,\n\toptions: { size: number },\n) => text.padEnd(options.size)\npad('a', { size: 1 })`,
		],
		[
			'several on one line',
			`const add = (a?: number, b?: number, c = 3) => [a, b, c]\nadd(1, 2, 3)`,
			`const add = (a: number, b: number, c: number) => [a, b, c]\nadd(1, 2, 3)`,
		],
		[
			'one inside a default that goes away',
			`const run = (job: (size: number) => number = (() => { const twice = (n = 2) => n * 2; return () => twice(1) })()) => job(1)\nrun(n => n)`,
			`const run = (job: (size: number) => number) => job(1)\nrun(n => n)`,
		],
		[
			'null and undefined that nobody passes',
			`const run = (a: string | null, b: null | string, c: null | undefined | string, d?: string | null) => [a, b, c, d]\nrun('a', 'b', 'c', 'd')`,
			`const run = (a: string, b: string, c: string, d: string) => [a, b, c, d]\nrun('a', 'b', 'c', 'd')`,
		],
		[
			'null on a line of its own',
			`const run = (\n\ta:\n\t\t| 'a'\n\t\t| null\n\t\t| 'b',\n) => a\nrun('a')`,
			`const run = (\n\ta:\n\t\t| 'a'\n\t\t| 'b',\n) => a\nrun('a')`,
		],
		[
			'null after a default that goes away',
			`const run = (a: string | null = null) => a\nrun('a')`,
			`const run = (a: string) => a\nrun('a')`,
		],
		[
			'what only shows after another fix',
			`const inner = (size?: number) => size\nconst outer = (size?: number) => inner(size)\nouter(1)`,
			`const inner = (size: number) => size\nconst outer = (size: number) => inner(size)\nouter(1)`,
		],
	])('%s', async (_, before, after) => {
		const { code, errors, fixed } = await fixAndExpectNothingLeft(main(before))

		expect(fixed).toEqual(main(after))
		expect(errors).toBe('')
		expect(code).toBe(0)
	})
})

describe('keeps the rest of the file', () => {
	const before = `const pad = (text: string, size?: number) => [text, size]\npad('a', 1)\nexport {}`
	const after = before.replace('size?:', 'size:')

	test.each<[string, (code: string) => string]>([
		['after characters of several bytes', code => `// é 漢 👩‍🚀 𝒳\nconst face = '👩‍🚀'; ${code}\nface`],
		['with a byte order mark', code => `\uFEFF${code}`],
		['with Windows line ends', code => `// one\n// two\n${code}\n`.replaceAll('\n', '\r\n')],
	])('%s', async (_, wrap) => {
		const { fixed } = await fixAndExpectNothingLeft({ 'src/main.ts': wrap(before) })

		expect(fixed).toEqual({ 'src/main.ts': wrap(after) })
	})
})

describe('leaves for a person', () => {
	test.each<[string, Files, string[], string]>([
		[
			'a default whose type is not plain to see',
			main(`const pad = (sizes = [1]) => sizes.length\npad([2])`),
			[],
			'error  `sizes` of `pad`: replace the default by a type, the only caller passes it  src/main.ts:2  parameter (by hand)',
		],
		[
			'a comment in the part that has to go',
			main(`const pad = (size: number /* in pixels */ | null) => size\npad(1)`),
			[],
			'error  `size` of `pad`: remove `| null`, nobody passes `null`  src/main.ts:2  parameter (by hand)',
		],
		[
			'a default that gets its type from elsewhere',
			main(`type Pad = (size: number | string) => unknown\nconst pad = ((size = 2) => size) satisfies Pad\npad(1)`),
			[],
			'',
		],
		[
			'a schema',
			main(
				`import { z } from 'zod'\nexport const Book = z.object({ title: z.string().optional() })\ntype Book = z.infer<typeof Book>\nconst show = (book: Book) => book.title\nshow({ title: 'a' })`,
			),
			['--schemas'],
			'error  `title` of `Book`: remove `optional`, the only place passes it  src/main.ts:5  schema (by hand)',
		],
	])('%s', async (_, files, args, line) => {
		const { code, fixed, output } = await fixAndExpectNothingLeft(files, args)

		expect(fixed).toEqual(files)
		expect(output).toContain(line)
		expect(output).not.toContain('--fix')
		expect(code).toBe(output.startsWith('✔ No ') ? 0 : 1)
	})
})

test('does not touch what must stay optional', async () => {
	const files = main(
		`const pad = (text: string, size?: number) => [text, size]\npad('a')\n// unoptional-ignore\nconst cut = (size?: number) => size\ncut(1)`,
	)

	expect(await fixAndExpectNothingLeft(files)).toEqual({
		code: 0,
		errors: '',
		fixed: files,
		output: '✔ No unnecessary optionals found.\nChecked 1 file in 0.1s.\n',
	})
})

test('reports what it fixed and what is left', async () => {
	const files = main(`const pad = (sizes = [1], width?: number) => [sizes, width]\npad([2], 1)`)
	const { code, output } = await fixAndExpectNothingLeft(files)

	expect(output).toBe(`src/main.ts
  1:14  error  \`sizes\` of \`pad\`: replace the default by a type, the only caller passes it  src/main.ts:2  parameter (by hand)

✔ Fixed 1 unnecessary optional in 1 file.
✖ 1 unnecessary optional in 1 file (1 by hand)
  If one must stay optional, put \`// unoptional-ignore\` on the line above it.
  A fallback for a required value, such as \`?? 1\`, is never used and can go.
Checked 1 file in 0.1s.
`)
	expect(code).toBe(1)
})

test('writes nothing when a file cannot be written back unharmed', async () => {
	const code = `const pad = (size?: number) => size\npad(1)\nexport {}`

	await withFolder({ 'src/a.ts': code, 'src/b.ts': code }, async root => {
		const latin = Buffer.from(`// caf\xe9\n${code}`, 'latin1')

		await Bun.write(join(root, 'src/b.ts'), latin)
		const { code: exit, errors } = await runCli(root, ['--fix'])

		expect(errors).toContain('src/b.ts')
		expect(errors).toContain('Stopped before writing')
		expect(exit).toBe(2)
		expect(readFileSync(join(root, 'src/a.ts'), 'utf8')).toBe(code)
		expect(readFileSync(join(root, 'src/b.ts'))).toEqual(latin)
	})
})

test('fixes a prop in a .vue file', async () => {
	const chip = (mark: string) =>
		`<template>\n\t<i>{{ label }} 👋</i>\n</template>\n\n<script setup lang="ts">\ndefineProps<{ label${mark}: string }>()\n</script>\n`
	const files = {
		'tsconfig.json': config(
			{ jsx: 'preserve' },
			{ contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }], include: ['src'] },
		),
		'src/Chip.vue': chip('?'),
		'src/App.vue': `<script setup lang="ts">\nimport Chip from './Chip.vue'\n</script>\n\n<template><Chip label="a" /></template>\n`,
	}

	expect((await fixAndExpectNothingLeft(files)).fixed).toEqual({
		...files,
		'src/Chip.vue': chip(''),
	})
})

test.each(['books-api', 'monorepo', 'react-notes', 'vue-recipes'])('fixes all of %s', async name => {
	const root = mkdtempSync(join(tmpdir(), 'unoptional-'))

	try {
		cpSync(resolve(import.meta.dirname, 'codebases', name), root, { recursive: true })
		linkDependencies(root)
		const found = await findingsIn(root)
		const after = await findingsIn(root, ['--fix'])
		const fixable = found.filter(({ status }) => status === 'fixable')

		expect(fixable).not.toEqual([])
		expect(after.filter(({ status }) => status === 'fixed').length).toBeGreaterThanOrEqual(fixable.length)
		expect((await findingsIn(root)).filter(({ status }) => status === 'fixable')).toEqual([])

		const tsc = Bun.spawn(['node', 'node_modules/typescript/bin/tsc', '-b', '--runExternalCode'], {
			cwd: root,
			stdout: 'pipe',
		})

		expect(await new Response(tsc.stdout).text()).toBe('')
		expect(await tsc.exited).toBe(0)
	} finally {
		rmSync(root, { recursive: true })
	}
})
