import { describe, expect, test } from 'bun:test'
import {
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	truncateSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { cacheFilesIn, plant } from './support/cache.ts'
import { runCli } from './support/cli.ts'
import { config, track, withFolder, type Files } from './support/workspace.ts'

const ADVICE = 'remove the `?`'
const PLANTED = 'PLANTED ADVICE'
const IGNORED = 'scripts/draft.ts'
const SECONDS_UNTIL_TIMES_ARE_TRUSTED = 2.1

const files: Files = {
	'.gitignore': `node_modules\n${IGNORED}`,
	'tsconfig.base.json': config(),
	'tsconfig.json': JSON.stringify({ extends: './tsconfig.base.json', include: ['src', 'types.d.ts'] }),
	'types.d.ts': 'interface Window { zoom: number }',
	'src/pad.ts': `import type { Theme } from 'theme'\nexport const pad = (size?: number, theme?: Theme) => [size, theme]\n`,
	'src/main.ts': `import { pad } from './pad'\npad(1, { color: 'red' })\n`,
	[IGNORED]: `import { pad } from '../src/pad'\npad()\n`,
	'notes/read-me.md': 'Nothing here.',
	'node_modules/theme/package.json': '{ "name": "theme", "types": "index.d.ts" }',
	'node_modules/theme/index.d.ts': 'export type Theme = { color: string }',
}
const inRepository = (use: (root: string) => Promise<void>) =>
	withFolder(files, async root => {
		track(root, ['.'])
		await use(root)
	})
const inFolder = (use: (root: string) => Promise<void>) =>
	withFolder(files, async root => {
		rmSync(join(root, IGNORED))
		await use(root)
	})
const write = (root: string, file: string, content: string) => {
	writeFileSync(join(root, file), content)
}
const add = (root: string, file: string, code: string) => {
	write(root, file, `${readFileSync(join(root, file), 'utf8')}${code}`)
}
const uncached = (root: string, args: string[] = []) => runCli(root, ['--no-cache', ...args])

describe('answers from the last run when nothing changed', () => {
	test('for a run with the same question', () =>
		inRepository(async root => {
			const first = await runCli(root)

			expect(first).toEqual(await uncached(root))
			expect(first.output).toContain(ADVICE)
			expect(await runCli(root)).toEqual(first)
			plant(root, ADVICE, PLANTED)
			expect((await runCli(root)).output).toBe(first.output.replaceAll(ADVICE, PLANTED))
			expect(await uncached(root)).toEqual(first)
		}))

	test('also when files only got another time, and once those times can be trusted', () =>
		inRepository(async root => {
			await runCli(root)
			plant(root, ADVICE, PLANTED)
			utimesSync(join(root, 'src/pad.ts'), 1, 1)
			expect((await runCli(root)).output).toContain(PLANTED)
			await Bun.sleep(SECONDS_UNTIL_TIMES_ARE_TRUSTED * 1000)
			expect((await runCli(root)).output).toContain(PLANTED)
			expect((await runCli(root)).output).toContain(PLANTED)
		}))

	test('also for only a file, and with accepted findings', () =>
		inRepository(async root => {
			await runCli(root)
			plant(root, ADVICE, PLANTED)
			expect((await runCli(root, ['src/pad.ts'])).output).toContain(PLANTED)
			expect((await runCli(root, ['src/main.ts'])).output).toStartWith('No unnecessary optionals found.')
			await runCli(root, ['--suppress'])
			expect((await runCli(root)).output).toStartWith('No new ones.')
			expect((await runCli(root, ['src/nope.ts'])).errors).toStartWith('src/nope.ts does not exist.')
			expect((await runCli(root, ['notes'])).errors).toStartWith('No tsconfig covers notes.')
		}))
})

type Change = (root: string) => void

const changes: [string, Change][] = [
	['a file that leaves the value out', root => add(root, 'src/main.ts', 'pad()\n')],
	['a new file', root => write(root, 'src/new.ts', `import { pad } from './pad'\npad()\n`)],
	[
		'a new file in a new folder',
		root => {
			mkdirSync(join(root, 'src/deep'))
			write(root, 'src/deep/new.ts', `import { pad } from '../pad'\npad()\n`)
		},
	],
	['a deleted file', root => rmSync(join(root, 'src/main.ts'))],
	['a renamed file', root => renameSync(join(root, 'src/pad.ts'), join(root, 'src/fill.ts'))],
	['the tsconfig', root => write(root, 'tsconfig.json', '{ "files": ["src/pad.ts"] }')],
	[
		'a tsconfig that the tsconfig extends',
		root => write(root, 'tsconfig.base.json', config({ paths: { theme: ['./x'] } })),
	],
	['a new tsconfig', root => write(root, 'src/tsconfig.json', '{ "files": ["pad.ts"] }')],
	['the package that gets published', root => write(root, 'package.json', '{ "name": "pad" }')],
	['a dependency', root => write(root, 'node_modules/theme/index.d.ts', 'export type Theme = { color: number }')],
	['a dependency that is gone', root => rmSync(join(root, 'node_modules/theme'), { recursive: true })],
	[
		'a dependency from elsewhere',
		root => {
			mkdirSync(join(root, 'src/node_modules/theme'), { recursive: true })
			write(root, 'src/node_modules/theme/index.d.ts', 'export type Theme = { color: number }')
		},
	],
	['the entry of a dependency', root => write(root, 'node_modules/theme/package.json', '{ "types": "other.d.ts" }')],
	[
		'a folder that becomes a link',
		root => {
			renameSync(join(root, 'src'), join(root, 'moved'))
			rmSync(join(root, 'moved/pad.ts'))
			symlinkSync(join(root, 'moved'), join(root, 'src'), 'junction')
		},
	],
	['a sample in a text', root => add(root, 'notes/read-me.md', '\n```ts\npad()\n```\n')],
]

describe.each([
	['in a repository', inRepository],
	['in any other folder', inFolder],
])('%s, looks again after a change of', (_, inPlace) => {
	test.each(changes)('%s', (_, change) =>
		inPlace(async root => {
			await runCli(root)
			plant(root, ADVICE, PLANTED)
			change(root)
			const { output, ...rest } = await runCli(root)

			expect(output).not.toContain(PLANTED)
			expect({ output, ...rest }).toEqual(await uncached(root))
			expect(await runCli(root)).toEqual({ output, ...rest })
		}),
	)
})

describe('looks again after a change of', () => {
	test.skipIf(process.platform === 'win32')('a file that keeps its size and its time', () =>
		inRepository(async root => {
			const file = join(root, 'src/main.ts')

			await Bun.sleep(SECONDS_UNTIL_TIMES_ARE_TRUSTED * 1000)
			await runCli(root)
			plant(root, ADVICE, PLANTED)
			const { atime, mtime, size } = statSync(file)

			writeFileSync(file, readFileSync(file, 'utf8').replace('red', 'tan'))
			utimesSync(file, atime, mtime)
			expect(statSync(file).size).toBe(size)
			expect((await runCli(root)).output).not.toContain(PLANTED)
		}),
	)

	test('the files that are ignored', () =>
		inRepository(async root => {
			await runCli(root)
			plant(root, ADVICE, PLANTED)
			write(root, '.gitignore', 'node_modules')
			expect((await runCli(root)).output).toBe('No unnecessary optionals found.\n')
		}))

	test('the question', () =>
		inRepository(async root => {
			await runCli(root)
			plant(root, ADVICE, PLANTED)

			for (const args of [['--schemas'], ['--runExternalCode'], ['tsconfig.json']]) {
				expect(await runCli(root, args)).toEqual(await uncached(root, args))
			}
			expect((await runCli(root)).output).toContain(PLANTED)
		}))
})

const withMapper: Files = {
	'tsconfig.json': config(
		{ jsx: 'preserve' },
		{
			contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'], options: { plugins: ['label'] } }],
			include: ['src'],
		},
	),
	'node_modules/label/index.js': 'module.exports = () => ({ version: 2.2 })\n',
	'src/Chip.vue': `<script setup lang="ts">\ndefineProps<{ label?: string }>()\n</script>\n`,
	'src/App.vue': `<script setup lang="ts">\nimport Chip from './Chip.vue'\n</script>\n<template><Chip label="a" /></template>\n`,
}

describe('looks again after a change of what translates other files:', () => {
	test.each([
		['a plugin', 'node_modules/label/index.js', 'module.exports = () => ({ version: 2.2, name: "other" })\n'],
		['what npm installed', 'node_modules/.package-lock.json', '{ "packages": {} }'],
	])('%s', (_, file, content) =>
		withFolder(withMapper, async root => {
			const args = ['--runExternalCode']
			const first = await runCli(root, args)

			expect(first.output).toContain(ADVICE)
			plant(root, ADVICE, PLANTED)
			expect((await runCli(root, args)).output).toContain(PLANTED)
			write(root, file, content)
			expect(await runCli(root, args)).toEqual(first)
		}),
	)
})

describe('does not trust', () => {
	test.each<[string, (file: string) => void]>([
		['a file that is cut off', file => truncateSync(file, statSync(file).size - 20)],
		['a file with other content', file => writeFileSync(file, readFileSync(file).toReversed())],
		['an empty file', file => writeFileSync(file, '')],
	])('%s', (_, damage) =>
		inRepository(async root => {
			const first = await runCli(root)

			plant(root, ADVICE, PLANTED)
			cacheFilesIn(root).forEach(damage)
			expect(await runCli(root)).toEqual(first)
			plant(root, ADVICE, PLANTED)
			expect((await runCli(root)).output).toContain(PLANTED)
		}),
	)
})
