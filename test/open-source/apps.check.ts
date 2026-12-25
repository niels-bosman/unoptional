import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findingsIn, namesOf } from '../support/cli.ts'
import { cloneOnce } from '../support/clone.ts'
import { apps, type App } from './apps.ts'

const modules = resolve(import.meta.dirname, '../../node_modules')

setDefaultTimeout(300_000)

const prepare = (name: string, app: App) =>
	cloneOnce(name, app, root => {
		for (const [file, content] of Object.entries(app.files)) {
			writeFileSync(join(root, file), content)
		}
		const mapper = join(root, 'node_modules/@vue/content-mapper')

		if (existsSync(join(root, 'node_modules/@vue')) && !existsSync(mapper)) {
			symlinkSync(join(modules, '@vue/content-mapper'), mapper)
		}
	})

describe.each(Object.entries(apps))('%s', (name, app) => {
	let root: string

	beforeAll(async () => {
		root = await prepare(name, app)
	}, 300_000)

	test('reports exactly the reviewed findings', async () => {
		expect(namesOf(await findingsIn(root, app.args))).toEqual(app.reviewedFindings)
	})

	test('drops a finding when one more use leaves the value out', async () => {
		const { code, file, silences } = app.twist

		try {
			writeFileSync(join(root, file), code)
			expect(namesOf(await findingsIn(root, app.args))).toEqual(
				app.reviewedFindings.filter(finding => !silences.includes(finding)),
			)
		} finally {
			rmSync(join(root, file))
		}
	})

	test('finds it again once that use is gone', async () => {
		expect(namesOf(await findingsIn(root, app.args))).toEqual(app.reviewedFindings)
	})
})
