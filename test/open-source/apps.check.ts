import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { findingsIn, namesOf } from '../support/cli.ts'
import { apps, type App } from './apps.ts'

/** Real apps from GitHub. Needs a network the first time, so `npm test` leaves these out. */
const modules = resolve(import.meta.dirname, '../../node_modules')
const cache = join(import.meta.dirname, '.cache')

setDefaultTimeout(300_000)

const run = async (command: string[], cwd: string) => {
	const { exited, stderr } = Bun.spawn(command, { cwd, stdout: 'ignore', stderr: 'pipe' })
	const [code, errors] = await Promise.all([exited, new Response(stderr).text()])

	if (code !== 0) {
		throw new Error(`${command.join(' ')} failed:\n${errors}`)
	}
}

const prepare = async (name: string, { commit, files = {}, folder, install, repository }: App) => {
	const clone = join(cache, `${name}-${commit}`)
	const root = join(clone, folder)
	const done = join(clone, '.ready')

	if (existsSync(done)) {
		return root
	}
	mkdirSync(clone, { recursive: true })
	await run(['git', 'init', '--quiet'], clone)
	await run(['git', 'fetch', '--quiet', '--depth', '1', repository, commit], clone)
	await run(['git', 'checkout', '--quiet', '--force', 'FETCH_HEAD'], clone)
	// Install scripts of other people's packages have no business here.
	await run(['npx', '--yes', ...install], root)

	for (const [file, content] of Object.entries(files)) {
		writeFileSync(join(root, file), content)
	}
	const mapper = join(root, 'node_modules/@vue/content-mapper')

	if (existsSync(join(root, 'node_modules/@vue')) && !existsSync(mapper)) {
		symlinkSync(join(modules, '@vue/content-mapper'), mapper)
	}
	writeFileSync(done, '')

	return root
}

describe.each(Object.entries(apps))('%s', (name, app) => {
	let root: string

	beforeAll(async () => {
		root = await prepare(name, app)
	}, 300_000)

	test('reports exactly the reviewed findings', async () => {
		expect(namesOf(await findingsIn(root, app.args))).toEqual(app.findings)
	})

	test('drops a finding when one more use leaves the value out', async () => {
		const { code, file, silences } = app.twist

		try {
			writeFileSync(join(root, file), code)
			expect(namesOf(await findingsIn(root, app.args))).toEqual(
				app.findings.filter(finding => !silences.includes(finding)),
			)
		} finally {
			rmSync(join(root, file))
		}
	})
})
