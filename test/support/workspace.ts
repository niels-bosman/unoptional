import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect } from 'bun:test'
import { findingsIn, namesOf } from './cli.ts'

/** File name → content. A line that ends in `// ← name` must be reported for that name. */
export type Files = Record<string, string>

const MARKER = /\/\/ ← ([\w$ ,]+?)(?: \/\/ .*)?$/

export const config = (compilerOptions: object = {}, rest: object = {}) =>
	JSON.stringify({
		compilerOptions: {
			strict: true,
			target: 'esnext',
			module: 'esnext',
			moduleResolution: 'bundler',
			jsx: 'react-jsx',
			skipLibCheck: true,
			noEmit: true,
			types: [],
			...compilerOptions,
		},
		...rest,
	})

/** Reads the markers. Returns `file:line name`, the form in which `check` returns its findings. */
export const markedIn = (files: Files) =>
	Object.entries(files)
		.flatMap(([file, content]) =>
			content.split('\n').flatMap((text, at) => {
				const names = MARKER.exec(text)?.[1]

				return names ? names.split(',').map(name => `${file}:${at + 1} ${name.trim()}`) : []
			}),
		)
		.sort()

export const withFolder = async <Result>(files: Files, use: (root: string) => Promise<Result>) => {
	const root = mkdtempSync(join(tmpdir(), 'unoptional-'))

	try {
		for (const [file, content] of Object.entries({
			'package.json': '{ "private": true }',
			'tsconfig.json': config(),
			...files,
		})) {
			mkdirSync(dirname(join(root, file)), { recursive: true })
			writeFileSync(join(root, file), content)
		}
		symlinkSync(resolve(import.meta.dirname, '../../node_modules'), join(root, 'node_modules'))

		return await use(root)
	} finally {
		rmSync(root, { recursive: true })
	}
}

/** Runs the tool on the files. `found` and `marked` must be equal. */
export const check = (files: Files, options: string[] = []) =>
	withFolder(files, async root => {
		const findings = await findingsIn(root, options)

		return {
			findings,
			found: namesOf(findings),
			marked: markedIn(files),
		}
	})

/** Every marked line is reported, and nothing else. */
export const expectMarked = async (files: Files, options?: string[]) => {
	const { found, marked } = await check(files, options)

	expect(found).toEqual(marked)
}

/**
 * Proves that a twist silences a finding. The files must be reported without the twist, so a test
 * cannot pass because the example never worked.
 */
export const expectSilencedBy = async (files: Files, twist: Files, options?: string[]) => {
	const [before, after] = await Promise.all([check(files, options), check({ ...files, ...twist }, options)])

	expect(before.found, 'without the twist').not.toEqual([])
	expect(before.found, 'without the twist').toEqual(before.marked)
	expect(after.found, 'with the twist').toEqual([])
}
