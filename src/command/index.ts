import { readFileSync } from 'node:fs'
import { checkAndFix, isForTests, type Finding, type Report } from '../checker.ts'
import { isRecord, parseJson } from '../json.ts'
import {
	countSuppressions,
	highestSuppressions,
	readSuppressions,
	suppressionsFor,
	suppressionsOutside,
	writeSuppressions,
} from '../suppressions.ts'
import { HELP, readArguments } from './arguments.ts'
import { report } from './report.ts'

type Outcome = { output: string; exitCode: number }

const readVersion = () => {
	const manifest = parseJson(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

	return isRecord(manifest) ? String(manifest.version) : ''
}

const describe = (checked: Report, suppressed: number) => {
	const { checksLeft, checksRemoved, configProblems, files, findings, uncheckedPackages } = checked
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

	return JSON.stringify({ summary, findings, checksLeft, uncheckedPackages, configProblems }, null, 2)
}

const readKept = (root: string, { configs, paths, suppress }: ReturnType<typeof readArguments>) => {
	if (suppress && configs.length + paths.length === 0) {
		return { before: {}, suppressions: {} }
	}
	const all = readSuppressions(root)
	const suppressions = suppress ? suppressionsOutside(root, paths, all) : all

	return { before: configs.length > 0 ? all : suppressions, suppressions }
}

const check = async (root: string, options: ReturnType<typeof readArguments>) => {
	const { cache, configs, fix, json, paths, prune, schemas, suppress, tests } = options
	const { before, suppressions } = readKept(root, options)
	const checked = await checkAndFix({ cache, configs, fix, paths, root, schemas, suppressions, tests })
	const { findings } = checked
	const kept = findings.filter(({ status }) => status === 'suppressed')
	const visible = findings.filter(({ status }) => status !== 'suppressed')
	const left = visible.filter(({ status }) => status !== 'fixed' && status !== 'warning')
	const accepted = visible.filter(finding => finding.status !== 'fixed' && !isForTests(finding))
	const unused = suppress || configs.length > 0 ? 0 : countSuppressions(suppressions) - kept.length

	if (suppress) {
		writeSuppressions(root, highestSuppressions(before, suppressionsFor(accepted)))
	} else if (prune && unused > 0) {
		writeSuppressions(root, suppressionsFor(kept))
	}
	const shown = { ...checked, findings: suppress ? visible.filter(({ status }) => status === 'fixed') : visible }
	const suppressed = suppress ? accepted.length : kept.length

	return {
		output: json
			? describe(shown, suppressed)
			: report(shown, { isAccepting: suppress, isPruned: prune, suppressed, unused }),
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
