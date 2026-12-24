import { spawnSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const MAX_LINES = 200

const folder = resolve(import.meta.dirname, '../checker')

const problemsIn = (file: string) => {
	const lines = readFileSync(join(folder, file), 'utf8').trimEnd().split('\n')
	const comments = lines.flatMap((line, at) => (/^\s*\/[/*]/.test(line) ? [`${file}:${at + 1} has a comment.`] : []))

	return lines.length > MAX_LINES ? [...comments, `${file} has more than ${MAX_LINES} lines.`] : comments
}

const problems = globSync('src/**/*.rs', { cwd: folder }).flatMap(problemsIn)
const failed = [
	['fmt', '--check'],
	['clippy', '--locked', '--target-dir', 'target'],
].filter(args => spawnSync('cargo', args, { cwd: folder, stdio: 'inherit' }).status !== 0)

console.log([...problems, ...failed.map(([name]) => `cargo ${name} failed.`)].join('\n'))
process.exitCode = problems.length + failed.length === 0 ? 0 : 1
