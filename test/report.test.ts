import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { findingsIn, runCli } from './support/cli.ts'
import { config, withFolder, type Files } from './support/workspace.ts'

const ESLINT_LINE = /^\s+(\d+):(\d+)\s+(error|warning|info)\s+(.*)\s\s+(.*)$/

const several: Files = {
	'src/a.ts': `export const pad = (size?: number, text = 'a') => [size, text]\nexport interface Box { width?: number }\n`,
	'src/b.ts': `import { pad, type Box } from './a'\nexport const cut = (sizes = [1]) => sizes\ncut([2])\npad(1, 'b')\nconst box: Box = { width: 1 }\nconsole.log(box)\n`,
}

const colored = (env: Record<string, string>) =>
	withFolder(several, async root => {
		const cli = resolve(import.meta.dirname, '../src/cli.ts')
		const { stdout } = Bun.spawn(['node', cli], { cwd: root, env: { ...process.env, ...env }, stdout: 'pipe' })

		return (await new Response(stdout).text()).includes('\u001B[')
	})

describe('the report', () => {
	test('has the layout of ESLint, which editors and GitHub turn into links', () =>
		withFolder(several, async root => {
			const { output } = await runCli(root)
			const [report = '', summary = ''] = output.split('\n✖ ')
			const files = report.trimEnd().split('\n\n')

			expect(files.map(file => file.split('\n')[0])).toEqual(['src/a.ts', 'src/b.ts'])
			expect(files.flatMap(file => file.split('\n').slice(1)).map(line => ESLINT_LINE.exec(line)?.slice(1, 6))).toEqual(
				[
					['1', '21', 'error', expect.stringContaining('`size` of `pad`'), 'parameter'],
					['1', '36', 'error', expect.stringContaining('`text` of `pad`'), 'parameter'],
					['2', '24', 'error', expect.stringContaining('`width` of `Box`'), 'field'],
					['2', '21', 'error', expect.stringContaining('`sizes` of `cut`'), 'parameter (by hand)'],
				],
			)
			expect(summary).toStartWith(
				'4 unnecessary optionals in 2 files (3 fixable, 1 by hand)\n  Run with --fix to make 3 of them required, and remove the checks that this makes useless.\n',
			)
			expect(summary).toEndWith('Checked 2 files in 0.1s.\n')
		}))

	test('has colors only where people see them', async () => {
		expect(await Promise.all([colored({}), colored({ FORCE_COLOR: '1' })])).toEqual([false, true])
	})
})

describe('names what the optional belongs to:', () => {
	const vue = {
		'tsconfig.json': config(
			{ jsx: 'preserve' },
			{ contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }] },
		),
		'src/App.vue': `<script setup lang="ts">\nimport Chip from './Chip.vue'\n</script>\n<template><Chip label="a" /></template>\n`,
	}
	const main = (code: string): Files => ({ 'src/main.ts': `${code}\nexport {}` })

	test.each<[string, Files, string]>([
		['a function', main('function pad(size?: number) { return size }\npad(1)'), 'pad'],
		['a function in a variable', main('const pad = (size?: number) => size\npad(1)'), 'pad'],
		[
			'a method',
			main('class Pad { private cut(size?: number) { return size }\n run() { this.cut(1) } }\nnew Pad().run()'),
			'cut',
		],
		['a class', main('class Pad { constructor(readonly size?: number) {} }\nnew Pad(1)'), 'Pad'],
		['a type', main('type Box = { size?: number }\nconst box: Box = { size: 1 }\nconsole.log(box)'), 'Box'],
		[
			'a function that takes an object',
			main('const pad = ({ size }: { size?: number }) => size\npad({ size: 1 })'),
			'pad',
		],
		[
			'a component of Vue',
			{ ...vue, 'src/Chip.vue': `<script setup lang="ts">\ndefineProps<{ label?: string }>()\n</script>\n` },
			'Chip',
		],
	])('%s', (_, files, owner) =>
		withFolder(files, async root => {
			expect((await findingsIn(root)).map(finding => finding.owner)).toEqual([owner])
		}),
	)
})

test('shows the first two lines that pass it', () => {
	const pad = `export const pad = (size?: number) => size\n`
	const call = `import { pad } from './pad'\npad(1); pad(2)\n`

	return withFolder({ 'src/pad.ts': pad, 'src/a.ts': call, 'src/b.ts': `${call}pad(3)\n` }, async root => {
		expect((await runCli(root)).output).toContain('all 5 callers pass it  src/a.ts:2, src/b.ts:2  parameter\n')
	})
})

test('names the first ten places that pass it, and counts them all', () => {
	const calls = Array.from({ length: 12 }, (_, at) => `pad(${at})`)

	return withFolder(
		{ 'src/main.ts': ['const pad = (size?: number) => size', ...calls, 'export {}'].join('\n') },
		async root => {
			const [finding] = await findingsIn(root)

			expect(finding?.callers).toBe(12)
			expect(finding?.passedAt).toEqual(Array.from({ length: 10 }, (_, at) => `src/main.ts:${at + 2}:1`))
		},
	)
})

describe('counts the places that give a field:', () => {
	test.each<[string, string, number]>([
		['an object in brackets', `export const box = (): Box => ({ height: 1 })`, 1],
		[
			'an object on each side of a choice',
			`export const box = (tall: boolean): Box => (tall ? { height: 2 } : { height: 1 })`,
			2,
		],
		['an object that a callback returns', `export const all: Box[] = [1, 2].map(height => ({ height }))`, 1],
		['a variable that is used twice', `const told = { height: 1 }\nexport const all: Box[] = [told, told]`, 2],
	])('%s', (_, code, places) =>
		withFolder({ 'src/main.ts': `type Box = { height?: number }\n${code}` }, async root => {
			expect((await findingsIn(root)).map(finding => finding.callers)).toEqual([places])
		}),
	)
})
