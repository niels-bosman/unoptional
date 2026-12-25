import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { Finding } from '../src/index.ts'
import { isRecord, parseJson } from '../src/json.ts'
import { findingsIn } from './support/cli.ts'
import { config, type Files } from './support/workspace.ts'

const LIB = 'packages/lib/src/index.ts'
const APP = 'packages/app/src/main.ts'
const REAL = ['packages/lib/src/index.ts:1 size fixable 1']
const POISON = ['packages/lib/src/index.ts:99 sentinel manual 1']

const SENTINEL = {
	advice: 'make it required',
	callers: 1,
	column: 1,
	file: LIB,
	kind: 'parameter',
	line: 99,
	name: 'sentinel',
	status: 'manual',
}

const PACKAGES: Files = {
	'packages/lib/package.json': '{ "name": "lib", "private": true }',
	'packages/lib/tsconfig.json': config({}, { include: ['src'] }),
	[LIB]: 'export const draw = (size?: number) => (size ?? 1) + 1\n',
	'packages/app/package.json': '{ "name": "app", "private": true }',
	'packages/app/tsconfig.json': config({}, { include: ['src'] }),
	[APP]: "import { draw } from '../../lib/src/index.ts'\n\nexport const shown = draw(2)\n",
}

const write = (root: string, files: Files) => {
	for (const [file, content] of Object.entries(files)) {
		mkdirSync(dirname(join(root, file)), { recursive: true })
		writeFileSync(join(root, file), content)
	}
}

const withRepo = async (files: Files, use: (root: string) => Promise<void>) => {
	const root = mkdtempSync(join(tmpdir(), '.unoptional-cache-'))

	try {
		write(root, { 'package.json': '{ "private": true }', ...files })
		mkdirSync(join(root, 'node_modules'), { recursive: true })

		await use(root)
	} finally {
		rmSync(root, { recursive: true, force: true })
	}
}

const storedIn = (root: string) => join(root, 'node_modules/.cache/unoptional/findings.json')

const poison = (root: string) => {
	const stored = parseJson(readFileSync(storedIn(root), 'utf8'))

	writeFileSync(storedIn(root), JSON.stringify({ ...(isRecord(stored) ? stored : {}), findings: [SENTINEL] }))
}

const shown = (findings: Finding[]) =>
	findings.map(({ callers, file, line, name, status }) => `${file}:${line} ${name} ${status} ${callers}`).toSorted()

const sameAsFullRun = async (root: string, options: string[] = []) => {
	const cached = await findingsIn(root, options)
	const fresh = await findingsIn(root, [...options, '--no-cache'])

	expect(shown(cached), 'the cache must answer exactly like a full run').toEqual(shown(fresh))

	return shown(cached)
}

const noticesAChangeTo = async (root: string, files: Files) => {
	expect(await sameAsFullRun(root)).toEqual(REAL)
	poison(root)
	write(root, files)

	expect(await sameAsFullRun(root), 'the change must retire what the cache stored').not.toEqual(POISON)
}

describe('the cache', () => {
	test('answers like a full run when nothing changed', async () => {
		await withRepo(PACKAGES, async root => {
			expect(await sameAsFullRun(root)).toEqual(REAL)
			expect(await sameAsFullRun(root)).toEqual(REAL)
		})
	})

	test('reuses the findings it stored', async () => {
		await withRepo(PACKAGES, async root => {
			await sameAsFullRun(root)
			poison(root)

			expect(shown(await findingsIn(root))).toEqual(POISON)
		})
	})

	test('drops a finding when another project stops passing the value', async () => {
		await withRepo(PACKAGES, async root => {
			expect(await sameAsFullRun(root)).toEqual(REAL)
			poison(root)

			write(root, { [APP]: "import { draw } from '../../lib/src/index.ts'\n\nexport const shown = draw()\n" })

			expect(await sameAsFullRun(root)).toEqual([])
		})
	})

	test('finds a new optional after an edit', async () => {
		await withRepo(PACKAGES, async root => {
			await sameAsFullRun(root)
			poison(root)

			write(root, {
				[LIB]: 'export const draw = (size?: number, tint?: string) => `${size ?? 1}${tint ?? ""}`\n',
				[APP]: "import { draw } from '../../lib/src/index.ts'\n\nexport const shown = draw(2, 'red')\n",
			})

			expect(await sameAsFullRun(root)).toEqual([...REAL, 'packages/lib/src/index.ts:1 tint fixable 1'])
		})
	})

	test('notices a new file that supplies nothing', async () => {
		await withRepo(PACKAGES, async root => {
			expect(await sameAsFullRun(root)).toEqual(REAL)
			poison(root)

			write(root, {
				'packages/app/src/later.ts': "import { draw } from '../../lib/src/index.ts'\n\nexport const own = draw()\n",
			})

			expect(await sameAsFullRun(root)).toEqual([])
		})
	})

	test('notices a deleted file', async () => {
		const extra = "import { draw } from '../../lib/src/index.ts'\n\nexport const own = draw()\n"

		await withRepo({ ...PACKAGES, 'packages/app/src/later.ts': extra }, async root => {
			expect(await sameAsFullRun(root)).toEqual([])
			poison(root)

			unlinkSync(join(root, 'packages/app/src/later.ts'))

			expect(await sameAsFullRun(root)).toEqual(REAL)
		})
	})

	test('notices a changed source', async () => {
		await withRepo(PACKAGES, async root => {
			await noticesAChangeTo(root, { [LIB]: 'export const draw = (size?: number) => (size ?? 1) + 2\n' })
		})
	})

	test('notices a changed package.json', async () => {
		await withRepo(PACKAGES, async root => {
			await noticesAChangeTo(root, { 'packages/lib/package.json': '{ "name": "lib" }' })
		})
	})

	test('notices a changed tsconfig', async () => {
		await withRepo(PACKAGES, async root => {
			await noticesAChangeTo(root, { 'packages/app/tsconfig.json': config({ strict: false }, { include: ['src'] }) })
		})
	})

	test('notices a changed lock file', async () => {
		await withRepo({ ...PACKAGES, 'package-lock.json': '{ "lockfileVersion": 3 }' }, async root => {
			await noticesAChangeTo(root, { 'package-lock.json': '{ "lockfileVersion": 3, "name": "root" }' })
		})
	})

	test('ignores a cache from another build of the tool', async () => {
		await withRepo(PACKAGES, async root => {
			expect(await sameAsFullRun(root)).toEqual(REAL)
			poison(root)

			const stored = parseJson(readFileSync(storedIn(root), 'utf8'))

			writeFileSync(storedIn(root), JSON.stringify({ ...(isRecord(stored) ? stored : {}), key: 'another build' }))

			expect(await sameAsFullRun(root)).toEqual(REAL)
		})
	})

	test('ignores a damaged cache', async () => {
		await withRepo(PACKAGES, async root => {
			expect(await sameAsFullRun(root)).toEqual(REAL)

			writeFileSync(storedIn(root), '{ not json')

			expect(await sameAsFullRun(root)).toEqual(REAL)
		})
	})
})
