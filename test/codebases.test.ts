import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findingsIn, namesOf } from './support/cli.ts'
import { markedIn, type Files } from './support/workspace.ts'

/**
 * Complete small apps. In each of them, a line that must be reported ends in `// ← name`, and every
 * other optional says why it must stay: `// kept: reason`. A new optional without either fails.
 */
const root = resolve(import.meta.dirname, 'codebases')

const filesIn = (folder: string): Files =>
	Object.fromEntries(
		readdirSync(folder, { recursive: true, encoding: 'utf8' })
			.filter(file => /\.(?:tsx?|vue|mjs)$/.test(file) && statSync(join(folder, file)).isFile())
			.map(file => [file, readFileSync(join(folder, file), 'utf8')]),
	)

describe.each(readdirSync(root))('%s', name => {
	const folder = join(root, name)
	const files = filesIn(folder)

	test('reports exactly the marked lines', async () => {
		const found = namesOf(await findingsIn(folder, ['--runExternalCode']))

		expect(found).toEqual(markedIn(files))
		expect(found).not.toEqual([])
	})

	test('explains every other optional', () => {
		const unexplained = Object.entries(files).flatMap(([file, content]) =>
			content
				.split('\n')
				.flatMap((line, at) =>
					/[\w\]]\?:|\.optional\(/.test(line) && !/← |kept: /.test(line) ? [`${file}:${at + 1}`] : [],
				),
		)

		expect(unexplained).toEqual([])
	})
})
