import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { cloneOnce } from '../test/support/clone.ts'
import { codebases } from './codebases.ts'

const RUNS = 3

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { against: { type: 'string', default: '' } },
})
const others = values.against === '' ? [] : [resolve(values.against)]
const checkouts = [...others, resolve(import.meta.dirname, '..')]
const unknown = positionals.filter(name => !Object.hasOwn(codebases, name))

if (unknown.length > 0) {
	throw new Error(`Unknown codebase ${unknown.join(', ')}. Use ${Object.keys(codebases).join(', ')}.`)
}

const runOnce = (checkout: string, root: string) => {
	const start = performance.now()
	const { status, stderr, stdout } = spawnSync(process.execPath, [join(checkout, 'src/cli.ts'), '--json'], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 1 << 28,
	})

	if (status !== 0 && status !== 1) {
		throw new Error(`${checkout} failed in ${root}:\n${stderr}`)
	}

	return { seconds: (performance.now() - start) / 1000, output: stdout }
}

const measure = (checkout: string, root: string) => {
	const runs = Array.from({ length: RUNS }, () => runOnce(checkout, root))
	const [fastest = 0, median = fastest] = runs.map(({ seconds }) => seconds).toSorted((a, b) => a - b)

	return { median, outputs: runs.map(({ output }) => output) }
}

const rowFor = (name: string, root: string) => {
	const measured = checkouts.map(checkout => measure(checkout, root))
	const times = measured.map(({ median }) => median)
	const [output = '[]', ...rest] = new Set(measured.flatMap(({ outputs }) => outputs))
	const findings: unknown = JSON.parse(output)
	const [before = 0, after = before] = times

	return [
		name,
		...times.map(seconds => `${seconds.toFixed(2)} s`),
		...(others.length > 0 ? [`${(before / after).toFixed(1)}x`] : []),
		rest.length > 0 ? 'DIFFERENT' : String(Array.isArray(findings) ? findings.length : 0),
	]
}

const print = (cells: string[]) => {
	console.log(`| ${cells.join(' | ')} |`)
}

const wanted = Object.entries(codebases).filter(([name]) => positionals.length === 0 || positionals.includes(name))
const header = ['Codebase', ...others.map(() => 'Before'), 'Now', ...others.map(() => 'Faster'), 'Findings']

print(header)
print(header.map(() => '---'))

for (const [name, codebase] of wanted) {
	print(rowFor(name, await cloneOnce(name, codebase, () => {})))
}
