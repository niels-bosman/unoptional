import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkAndFix, type Finding } from '../checker.ts'
import { UsageError } from '../errors.ts'
import { isRecord, parseJson } from '../json.ts'
import { countSuppressions, readSuppressions, writeSuppressions } from '../suppressions.ts'
import { HELP, readArguments } from './arguments.ts'
import { report, type Run } from './report.ts'

type Outcome = { output: string; exitCode: number }

const readVersion = () => {
	const manifest = parseJson(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

	return isRecord(manifest) ? String(manifest.version) : ''
}

const describe = (findings: Finding[], { files, old, suppressed }: Run) => {
	const count = (wanted: Finding['status']) => findings.filter(({ status }) => status === wanted).length
	const summary = {
		files,
		fixable: count('fixable'),
		manual: count('manual'),
		warnings: count('warning'),
		fixed: count('fixed'),
		suppressed,
		old,
	}

	return JSON.stringify({ summary, findings }, null, 2)
}

const check = async (root: string, options: ReturnType<typeof readArguments>) => {
	const { cache, configs, fix, json, paths, schemas, since, suppress, tests } = options
	const suppressions = suppress ? {} : readSuppressions(root)
	const lost = since === null ? [] : paths.filter(path => !existsSync(resolve(root, path)))

	if (lost.length > 0) {
		throw new UsageError(`${lost.join(', ')} does not exist. To compare with a branch or commit, write --new=<name>.`)
	}
	const settings = { cache, configs, fix, paths, root, schemas, since, suppressions, tests }
	const { findings, ...compared } = await checkAndFix(settings)
	const visible = findings.filter(({ status }) => status !== 'suppressed' && status !== 'old')
	const left = visible.filter(({ status }) => status !== 'fixed' && status !== 'warning')

	if (suppress) {
		writeSuppressions(root, left)
	}
	const shown = suppress ? visible.filter(({ status }) => status === 'fixed') : visible
	const suppressed = suppress ? left.length : findings.filter(({ status }) => status === 'suppressed').length
	const unused = suppress ? 0 : countSuppressions(suppressions) - suppressed
	const old = findings.filter(({ status }) => status === 'old').length
	const run = { ...compared, isAccepting: suppress, old, suppressed, unused }

	return {
		output: json ? describe(shown, run) : report(shown, run),
		exitCode: left.length > 0 && !suppress ? 1 : 0,
	}
}

export const runCommand = async (root: string, args: string[]): Promise<Outcome> => {
	const options = readArguments(args)

	if (options.help || options.version) {
		return { output: options.help ? HELP : readVersion(), exitCode: 0 }
	}

	return check(root, options)
}
