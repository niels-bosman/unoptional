import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { text } from 'node:stream/consumers'

export type Source = { repository: string; commit: string; folder: string; install: string[] }

const CACHE = resolve(import.meta.dirname, '../open-source/.cache')
const WITHOUT_THEIR_TOOLS = { ...process.env, MISE_IGNORED_CONFIG_PATHS: CACHE }

const run = async (command: string, args: string[], cwd: string) => {
	const { promise: code, resolve: close } = Promise.withResolvers<number | null>()
	const child = spawn(command, args, { cwd, env: WITHOUT_THEIR_TOOLS, stdio: ['ignore', 'ignore', 'pipe'] })

	child.on('close', close)
	const errors = await text(child.stderr)

	if ((await code) !== 0) {
		throw new Error(`${command} ${args.join(' ')} failed:\n${errors}`)
	}
}

export const cloneOnce = async (name: string, source: Source, finish: (root: string) => void) => {
	const { commit, folder, install, repository } = source
	const clone = join(CACHE, `${name}-${commit}`)
	const root = join(clone, folder)
	const done = join(clone, '.ready')

	if (existsSync(done)) {
		return root
	}
	mkdirSync(clone, { recursive: true })
	await run('git', ['init', '--quiet'], clone)
	await run('git', ['fetch', '--quiet', '--depth', '1', repository, commit], clone)
	await run('git', ['checkout', '--quiet', '--force', 'FETCH_HEAD'], clone)
	await run('npx', ['--yes', ...install], root)
	finish(root)
	writeFileSync(done, '')

	return root
}
