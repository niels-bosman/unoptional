import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect } from 'bun:test'
import { findingsIn, namesOf } from './cli.ts'

export type Files = Record<string, string>

const HIDDEN_FOLDER = '.unoptional-'
const DEPENDENCIES = resolve(import.meta.dirname, '../../node_modules')
const TRIES = 50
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

export const linkDependencies = (root: string) => {
	const folder = join(root, 'node_modules')

	mkdirSync(folder, { recursive: true })

	for (const name of readdirSync(DEPENDENCIES).filter(name => !name.startsWith('.'))) {
		if (!existsSync(join(folder, name))) {
			symlinkSync(join(DEPENDENCIES, name), join(folder, name), 'junction')
		}
	}
}

const write = (root: string, files: [string, string][]) => {
	for (const [file, content] of files) {
		mkdirSync(dirname(join(root, file)), { recursive: true })
		writeFileSync(join(root, file), content)
	}
}

const withDefaults = (files: Files): Files => ({
	'package.json': '{ "private": true }',
	'tsconfig.json': config(),
	...files,
})

export const replaceFiles = (root: string, before: Files, after: Files) => {
	const [old, wanted] = [withDefaults(before), withDefaults(after)]

	for (const file of Object.keys(old).filter(file => !(file in wanted))) {
		rmSync(join(root, file))
	}

	write(
		root,
		Object.entries(wanted).filter(([file, content]) => old[file] !== content),
	)
}

export const removeFolder = async (root: string, triesLeft = TRIES): Promise<void> => {
	try {
		rmSync(root, { recursive: true, force: true })
	} catch (error) {
		if (triesLeft === 0) {
			throw error
		}
		await Bun.sleep(100)
		await removeFolder(root, triesLeft - 1)
	}
}

export const withFolder = async <Result>(files: Files, use: (root: string) => Promise<Result>) => {
	const root = mkdtempSync(join(tmpdir(), HIDDEN_FOLDER))

	try {
		write(root, Object.entries(withDefaults(files)))
		linkDependencies(root)

		return await use(root)
	} finally {
		await removeFolder(root)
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

const foundWhileEditing = (states: Files[], options: string[]) =>
	withFolder({}, async root => {
		const found: string[][] = []
		let before: Files = {}

		for (const files of states) {
			replaceFiles(root, before, files)
			before = files
			found.push(namesOf(await findingsIn(root, options)))
		}

		return found
	})

export const expectSilencedBy = async (files: Files, twist: Files, options: string[] = []) => {
	const twisted = { ...files, ...twist }
	const [before, [first, without, again]] = await Promise.all([
		checkOnce(files, options),
		foundWhileEditing([twisted, files, twisted], options),
	])

	expect(before.found, 'without the twist').not.toEqual([])
	expect(before.found, 'without the twist').toEqual(before.marked)
	expect(first, 'with the twist').toEqual([])
	expect(without, 'after an edit takes the twist away').toEqual(before.marked)
	expect(again, 'after an edit brings the twist back').toEqual([])
}
