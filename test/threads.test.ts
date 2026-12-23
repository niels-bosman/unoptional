import { describe, expect, test } from 'bun:test'
import { check, expectSilencedBy, type Files } from './support/workspace.ts'

describe('in one project large enough for several threads', () => {
	const use = (box: string, call: string) =>
		`import { pad, type Box } from './boxes.ts'\nexport const box: Box = ${box}\n${call}`
	const large: Files = {
		'src/boxes.ts': `export type Box = { width: number; height?: number } // ← height\nexport const pad = (text: string, size = 2) => text.padEnd(size) // ← size`,
		...Object.fromEntries(
			Array.from({ length: 600 }, (_, index) => [`src/use-${index}.ts`, use('{ width: 1, height: 1 }', `pad('a', 1)`)]),
		),
	}

	test('reports what every file supplies, and counts all of them', async () => {
		const { findings, found, marked } = await check(large)

		expect(found).toEqual(marked)
		expect(findings.map(({ callers }) => callers)).toEqual([600, 600])
	})

	test('stays silent when the last file leaves it out', () =>
		expectSilencedBy(large, { 'src/use-599.ts': use('{ width: 1 }', `pad('a')`) }))
})
