import { describe, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runCli } from './support/cli.ts'
import { linkDependencies } from './support/workspace.ts'

const CODEBASES = resolve(import.meta.dirname, 'codebases')
const ARGS = ['--json', '--runExternalCode']

const edits: Record<string, (code: string) => string> = {
	'moving every line': code => `\n${code}`,
	'leaving a value out': code =>
		code.replace(/, [\w.'"]+(?=\))| \w+=(?:"[^"]*"|\{\w+\})|\n\t+\w+: [\w.'"]+,(?=\n)/, ''),
	'taking a mark away': code => code.replace(/\?(?=: )/, ''),
	'adding a mark': code => code.replace(/(?<=\w)(?=: (?:string|number|boolean)\b)/, '?'),
	'emptying the file': () => '',
}

describe.each(readdirSync(CODEBASES))('the cache changes nothing about %s after', name => {
	test.each(Object.entries(edits))(
		'%s',
		async (_, edit) => {
			const root = mkdtempSync(join(tmpdir(), 'unoptional-'))

			try {
				cpSync(join(CODEBASES, name), root, { recursive: true })
				linkDependencies(root)
				await runCli(root, ARGS)
				const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
				let changed = 0

				for (const file of files.filter(file => /\.(?:tsx?|vue)$/.test(file) && !file.includes('node_modules'))) {
					const path = join(root, file)
					const before = readFileSync(path, 'utf8')
					const after = edit(before)

					if (after === before) {
						continue
					}
					writeFileSync(path, after)
					const [cached, checked] = await Promise.all([runCli(root, ARGS), runCli(root, ['--no-cache', ...ARGS])])

					expect(cached, `after an edit of ${file}`).toEqual(checked)
					changed += 1
				}
				expect(changed).toBeGreaterThan(0)
			} finally {
				rmSync(root, { recursive: true })
			}
		},
		300_000,
	)
})
