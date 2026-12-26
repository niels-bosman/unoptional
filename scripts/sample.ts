import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { cloneOnce } from '../test/support/clone.ts'
import { isRecord } from '../src/json.ts'
import { unseen, type Unseen } from './unseen.ts'

const SIZE = 300
const SEED = 'unoptional'
const MAPPER = '@vue/content-mapper'
const here = resolve(import.meta.dirname, '..')

const readVue = (root: string, configs: string[]) => {
	for (const config of configs) {
		const path = join(root, config)
		const mappers = `"contentMappers": [{ "package": "${MAPPER}", "extensions": [".vue"] }],`

		writeFileSync(path, readFileSync(path, 'utf8').replace('{', `{ ${mappers}`))
	}

	if (configs.length > 0 && !existsSync(join(root, 'node_modules', MAPPER))) {
		mkdirSync(join(root, 'node_modules/@vue'), { recursive: true })
		symlinkSync(join(here, 'node_modules', MAPPER), join(root, 'node_modules', MAPPER))
	}
}

const orderOf = (finding: string) => createHash('sha256').update(`${SEED} ${finding}`).digest('hex')

const getOnce = async ([name, source]: [string, Unseen]) => ({
	name,
	root: await cloneOnce(name, source, clone => {
		readVue(clone, source.configsWithVue)
	}),
})

const findingsOf = ({ name, root }: { name: string; root: string }) => {
	const { status, stderr, stdout } = spawnSync(process.execPath, [join(here, 'dist/cli.js'), '--json', '--no-cache'], {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 1 << 28,
	})

	if (status !== 0 && status !== 1) {
		throw new Error(`The check failed in ${root}:\n${stderr}`)
	}
	const answer: unknown = JSON.parse(stdout)

	return (isRecord(answer) && Array.isArray(answer.findings) ? answer.findings : [])
		.filter(isRecord)
		.map(({ advice, column, file, line, name: value, owner }) =>
			[name, [file, line, column].join(':'), value, owner, advice].join('\t'),
		)
		.toSorted((one, other) => (orderOf(one) < orderOf(other) ? -1 : 1))
}

if (spawnSync('npm run build', { cwd: here, shell: true }).status !== 0) {
	throw new Error('This does not build. Run npm run build.')
}

const drawn: Array<{ turn: number; finding: string }> = []

for (const project of await Promise.all(Object.entries(unseen).map(getOnce))) {
	const findings = findingsOf(project)

	console.error(`${project.name}: ${findings.length} findings`)
	drawn.push(...findings.map((finding, turn) => ({ turn, finding })))
}

console.log(
	drawn
		.toSorted((one, other) => one.turn - other.turn)
		.slice(0, SIZE)
		.map(({ finding }) => finding)
		.toSorted()
		.join('\n'),
)
