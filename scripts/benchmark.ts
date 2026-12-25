import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { cloneOnce } from '../test/support/clone.ts'
import { codebases, type Codebase } from './codebases.ts'

const RUNS = 3

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { against: { type: 'string', default: '' } },
})
const others = values.against === '' ? [] : [resolve(values.against)]
const CURRENT = resolve(import.meta.dirname, '..')
const checkouts = [...others, CURRENT]
const unknown = positionals.filter(name => !Object.hasOwn(codebases, name))

if (unknown.length > 0) {
	throw new Error(`Unknown codebase ${unknown.join(', ')}. Use ${Object.keys(codebases).join(', ')}.`)
}

type Subject = { name: string; root: string; codebase: Codebase }

const runOnce = (checkout: string, { codebase, root }: Subject, extra: string[]) => {
	const start = performance.now()
	const { status, stderr, stdout } = spawnSync(
		process.execPath,
		[join(checkout, 'src/cli.ts'), '--json', ...extra, ...codebase.args],
		{
			cwd: root,
			encoding: 'utf8',
			maxBuffer: 1 << 28,
		},
	)

	if (status !== 0 && status !== 1) {
		throw new Error(`${checkout} failed in ${root}:\n${stderr}`)
	}

	return { seconds: (performance.now() - start) / 1000, output: stdout }
}

const measure = (checkout: string, subject: Subject, extra: string[]) => {
	const runs = Array.from({ length: RUNS }, () => runOnce(checkout, subject, extra))
	const [fastest = 0, median = fastest] = runs.map(({ seconds }) => seconds).toSorted((a, b) => a - b)

	return { median, outputs: runs.map(({ output }) => output) }
}

const rowFor = (subject: Subject) => {
	const measured = checkouts.map(checkout => measure(checkout, subject, ['--no-cache']))
	const times = measured.map(({ median }) => median)

	runOnce(CURRENT, subject, [])
	const warm = measure(CURRENT, subject, [])
	const [output = '[]', ...rest] = new Set([...measured, warm].flatMap(({ outputs }) => outputs))
	const findings: unknown = JSON.parse(output)
	const [before = 0, after = before] = times
	const [cold = 0] = times.toReversed()

	return [
		subject.name,
		...times.map(seconds => `${seconds.toFixed(2)} s`),
		...(others.length > 0 ? [`${(before / after).toFixed(1)}x`] : []),
		`${warm.median.toFixed(2)} s`,
		`${(cold / warm.median).toFixed(1)}x`,
		rest.length > 0 ? 'DIFFERENT' : String(Array.isArray(findings) ? findings.length : 0),
	]
}

const print = (cells: string[]) => {
	console.log(`| ${cells.join(' | ')} |`)
}

const wanted = Object.entries(codebases).filter(([name]) => positionals.length === 0 || positionals.includes(name))
const header = [
	'Codebase',
	...others.map(() => 'Before'),
	'Cold',
	...others.map(() => 'Faster'),
	'Warm',
	'Cache',
	'Findings',
]

const subjects: Subject[] = []

for (const [name, codebase] of wanted) {
	console.error(`Getting ${name}`)
	subjects.push({ name, codebase, root: await cloneOnce(name, codebase, () => {}) })
}

print(header)
print(header.map(() => '---'))

for (const subject of subjects) {
	print(rowFor(subject))
}
