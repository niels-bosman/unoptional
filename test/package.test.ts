import { expect, test } from 'bun:test'
import { readdirSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { withFolder } from './support/workspace.ts'

const run = async (cwd: string, args: string[]) => {
	const { exited, stderr, stdout } = Bun.spawn(['node', ...args], { cwd, stdout: 'pipe', stderr: 'pipe' })
	const [code, errors, output] = await Promise.all([exited, new Response(stderr).text(), new Response(stdout).text()])

	return { code, errors, output }
}

test('the published packages find the checker next to them, and say so when it is missing', () =>
	withFolder({ 'src/main.ts': `const pad = (size?: number) => size\npad(1)\nexport {}` }, async root => {
		const installed = join(root, 'installed/node_modules')
		const check = () => run(root, [join(installed, 'unoptional/dist/cli.js')])
		const split = await run(root, [resolve(import.meta.dirname, '../scripts/split-package.ts'), installed])

		expect(split.errors).toBe('')
		expect((await check()).errors).toContain('with optional dependencies')

		for (const system of readdirSync(installed).filter(folder => folder !== 'unoptional')) {
			renameSync(join(installed, system), join(installed, `unoptional-${system}`))
		}
		const { code, errors, output } = await check()

		expect(errors).toBe('')
		expect(output).toStartWith('src/main.ts\n  1:14  error  `size` of `pad`: remove the `?`')
		expect(code).toBe(1)
	}))
