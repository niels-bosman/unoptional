import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect } from 'bun:test'
import { findingsIn, namesOf } from './cli.ts'

export type Files = Record<string, string>

const HIDDEN_FOLDER = '.unoptional-'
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

export const markedIn = (files: Files) =>
	Object.entries(files)
		.flatMap(([file, content]) =>
			content.split('\n').flatMap((text, at) => {
				const names = MARKER.exec(text)?.[1]

				return names ? names.split(',').map(name => `${file}:${at + 1} ${name.trim()}`) : []
			}),
		)
		.toSorted()

export const withFolder = async <Result>(files: Files, use: (root: string) => Promise<Result>) => {
	const root = mkdtempSync(join(tmpdir(), HIDDEN_FOLDER))

	try {
		for (const [file, content] of Object.entries({
			'package.json': '{ "private": true }',
			'tsconfig.json': config(),
			...files,
		})) {
			mkdirSync(dirname(join(root, file)), { recursive: true })
			writeFileSync(join(root, file), content)
		}
		symlinkSync(resolve(import.meta.dirname, '../../node_modules'), join(root, 'node_modules'), 'junction')

		return await use(root)
	} finally {
		rmSync(root, { recursive: true })
	}
}

export const track = (root: string, files: string[]) => {
	for (const args of [
		['init', '--quiet'],
		['add', ...files],
	]) {
		expect(Bun.spawnSync(['git', ...args], { cwd: root }).success).toBe(true)
	}
}

export const check = (files: Files, options: string[] = []) =>
	withFolder(files, async root => {
		const findings = await findingsIn(root, options)

		return {
			findings,
			found: namesOf(findings),
			marked: markedIn(files),
		}
	})

const checked = new Map<string, ReturnType<typeof check>>()

const checkOnce = (files: Files, options: string[]) => {
	const key = JSON.stringify([files, options])
	const result = checked.get(key) ?? check(files, options)

	checked.set(key, result)

	return result
}

export const expectMarked = async (files: Files, options: string[] = []) => {
	const { found, marked } = await check(files, options)

	expect(found).toEqual(marked)
}

export const expectSilencedBy = async (files: Files, twist: Files, options: string[] = []) => {
	const [before, after] = await Promise.all([checkOnce(files, options), check({ ...files, ...twist }, options)])

	expect(before.found, 'without the twist').not.toEqual([])
	expect(before.found, 'without the twist').toEqual(before.marked)
	expect(after.found, 'with the twist').toEqual([])
}
