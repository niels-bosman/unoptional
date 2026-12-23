import { spawn } from 'node:child_process'
import { text } from 'node:stream/consumers'

const CHECKS = ['check', 'lint', 'self-check', 'test']

const run = async (check: string) => {
	const start = performance.now()
	const { promise: code, resolve } = Promise.withResolvers<number | null>()
	const child = spawn('npm', ['run', '--silent', check], { stdio: ['ignore', 'pipe', 'pipe'] })

	child.on('close', resolve)
	const output = await Promise.all([text(child.stdout), text(child.stderr)])
	const passed = (await code) === 0
	const seconds = ((performance.now() - start) / 1000).toFixed(1)

	console.log(passed ? `ok      ${check} (${seconds}s)` : `FAILED  ${check} (${seconds}s)`)

	return passed ? [] : [`\nnpm run ${check}\n${output.join('').replaceAll(/^\(pass\).*\n/gm, '')}`]
}

const failures = (await Promise.all(CHECKS.map(run))).flat()

console.log(failures.join('\n'))
process.exitCode = failures.length === 0 ? 0 : 1
