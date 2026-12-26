import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { cloneOnce } from '../test/support/clone.ts'
import { isRecord } from '../src/json.ts'
import { codebases, type Codebase } from './codebases.ts'

const RUNS = 3
const EDITS = 5
const CACHE = 'node_modules/.cache/unoptional'
const ADDED = '\nexport const addedByTheBenchmark = (size?: number) => size\n'

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { against: { type: 'string', default: '' } },
})
const here = resolve(import.meta.dirname, '..')
const others = values.against === '' ? [] : [resolve(values.against)]
const unknown = positionals.filter(name => !Object.hasOwn(codebases, name))

if (unknown.length > 0) {
	throw new Error(`Unknown codebase ${unknown.join(', ')}. Use ${Object.keys(codebases).join(', ')}.`)
}

type Subject = { name: string; root: string; codebase: Codebase }
type Run = { seconds: number; output: string }

const findingsIn = (output: string): string[] => {
	const answer: unknown = JSON.parse(output)
	const findings = isRecord(answer) ? answer.findings : answer

	return (Array.isArray(findings) ? findings : [])
		.filter(isRecord)
		.map(({ advice, callers, column, file, line, name }) => [file, line, column, name, callers, advice].join(' '))
}

const run = (checkout: string, { codebase, root }: Subject, args: string[] = []): Run => {
	const start = performance.now()
	const { status, stderr, stdout } = spawnSync(
		process.execPath,
		[join(checkout, 'dist/cli.js'), '--json', ...codebase.args, ...args],
		{ cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 },
	)

	if (status !== 0 && status !== 1) {
		throw new Error(`${checkout} failed in ${root}:\n${stderr}`)
	}

	return { seconds: (performance.now() - start) / 1000, output: stdout }
}

const medianOf = (runs: Run[]) => runs.map(({ seconds }) => seconds).toSorted((a, b) => a - b)[runs.length >> 1] ?? 0

const repeat = <Result>(times: number, once: (at: number) => Result) =>
	Array.from({ length: times }, (_, at) => once(at))

const runWithoutCache = (checkout: string, subject: Subject) => {
	rmSync(join(subject.root, CACHE), { recursive: true, force: true })

	return run(checkout, subject)
}

const filesToEdit = ({ root }: Subject) => {
	const { stdout } = spawnSync('git', ['ls-files', '*.ts', '*.tsx'], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 1 << 28,
	})
	const files = stdout.split('\n').filter(file => file !== '' && !/\.d\.ts$|test|spec|node_modules/.test(file))

	return repeat(EDITS, at => join(root, files[Math.floor(((at + 0.5) / EDITS) * files.length)] ?? '')).filter(
		existsSync,
	)
}

const runAfterEdit = (file: string, subject: Subject) => {
	const code = readFileSync(file)

	try {
		writeFileSync(file, `${code.toString()}${ADDED}`)
		const cached = run(here, subject)

		return { cached, isRight: cached.output === run(here, subject, ['--no-cache']).output }
	} finally {
		writeFileSync(file, code)
	}
}

const changesBetween = (before: string[], after: string[]) => [
	...before.filter(finding => !after.includes(finding)).map(finding => `- ${finding}`),
	...after.filter(finding => !before.includes(finding)).map(finding => `+ ${finding}`),
]

const measure = (subject: Subject) => {
	const before = others.flatMap(checkout => repeat(RUNS, () => runWithoutCache(checkout, subject)))
	const first = repeat(RUNS, () => runWithoutCache(here, subject))
	const again = repeat(RUNS, () => run(here, subject))
	const edited = filesToEdit(subject).map(file => runAfterEdit(file, subject))
	const outputs = new Set([...before, ...first, ...again].map(({ output }) => findingsIn(output).join('\n')))
	const isRight = outputs.size === 1 && edited.every(({ isRight }) => isRight)
	const old = medianOf(others.length > 0 ? before : first)
	const compared = (runs: Run[]) => `${medianOf(runs).toFixed(2)} s (${(old / medianOf(runs)).toFixed(1)}x)`
	const findings = findingsIn(first[0]?.output ?? '[]')
	const row = [
		subject.name,
		`${old.toFixed(2)} s`,
		...(others.length > 0 ? [compared(first)] : []),
		compared(edited.map(({ cached }) => cached)),
		compared(again),
		isRight ? String(findings.length) : 'DIFFERENT',
	]

	return { row, changes: before.slice(0, 1).flatMap(({ output }) => changesBetween(findingsIn(output), findings)) }
}

const print = (cells: string[]) => {
	console.log(`| ${cells.join(' | ')} |`)
}

const wanted = Object.entries(codebases).filter(([name]) => positionals.length === 0 || positionals.includes(name))
const header = [
	'Codebase',
	...(others.length > 0 ? ['Before', 'First run'] : ['First run']),
	'After an edit',
	'Nothing changed',
	'Findings',
]

for (const checkout of [here, ...others]) {
	if (spawnSync('npm run build', { cwd: checkout, shell: true }).status !== 0) {
		throw new Error(`${checkout} does not build. Run npm run build there.`)
	}
}

const subjects: Subject[] = []

for (const [name, codebase] of wanted) {
	console.error(`Getting ${name}`)
	subjects.push({ name, codebase, root: await cloneOnce(name, codebase, () => {}) })
}

print(header)
print(header.map(() => '---'))

const results = subjects.map(subject => {
	const { changes, row } = measure(subject)
	print(row)

	return { name: subject.name, changes }
})

for (const { changes, name } of results.filter(({ changes }) => changes.length > 0)) {
	console.log(`\n${name}: - only before, + only now\n${changes.join('\n')}`)
}
