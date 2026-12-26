import { readFileSync } from 'node:fs'
import { checkAndFix, isForTests, type Finding, type Report } from '../checker.ts'
import { isRecord, parseJson } from '../json.ts'
import { countSuppressions, readSuppressions, writeSuppressions } from '../suppressions.ts'
import { HELP, readArguments } from './arguments.ts'
import { report } from './report.ts'

type Outcome = { output: string; exitCode: number }

const readVersion = () => {
	const manifest = parseJson(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

	return isRecord(manifest) ? String(manifest.version) : ''
}

const describe = ({ checksLeft, checksRemoved, files, findings }: Report, suppressed: number) => {
	const count = (wanted: Finding['status']) => findings.filter(({ status }) => status === wanted).length
	const summary = {
		files,
		fixable: count('fixable'),
		manual: count('manual'),
		warnings: count('warning'),
		fixed: count('fixed'),
		checksRemoved,
		suppressed,
	}

	return JSON.stringify({ summary, findings, checksLeft }, null, 2)
}

const check = async (root: string, options: ReturnType<typeof readArguments>) => {
	const { cache, configs, fix, json, paths, schemas, suppress, tests } = options
	const suppressions = suppress ? {} : readSuppressions(root)
	const checked = await checkAndFix({ cache, configs, fix, paths, root, schemas, suppressions, tests })
	const { findings } = checked
	const visible = findings.filter(({ status }) => status !== 'suppressed')
	const left = visible.filter(({ status }) => status !== 'fixed' && status !== 'warning')
	const accepted = visible.filter(finding => finding.status !== 'fixed' && !isForTests(finding))

	if (suppress) {
		writeSuppressions(root, accepted)
	}
	const shown = { ...checked, findings: suppress ? visible.filter(({ status }) => status === 'fixed') : visible }
	const suppressed = suppress ? accepted.length : findings.length - visible.length
	const unused = suppress ? 0 : countSuppressions(suppressions) - suppressed

	return {
		output: json ? describe(shown, suppressed) : report(shown, { isAccepting: suppress, suppressed, unused }),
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
