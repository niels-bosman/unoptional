import { findUnnecessaryOptionals } from '../index.ts'
import { countSuppressions, readSuppressions, writeSuppressions } from '../suppressions.ts'
import { HELP, readArguments } from './arguments.ts'
import { report } from './report.ts'

type Outcome = { output: string; exitCode: number }

const check = async (root: string, { json, suppress, ...options }: ReturnType<typeof readArguments>) => {
	const suppressions = suppress ? {} : readSuppressions(root)
	const findings = await findUnnecessaryOptionals({ ...options, root, suppressions })
	const visible = findings.filter(({ status }) => status !== 'suppressed')
	const left = visible.filter(({ status }) => status !== 'fixed')

	if (suppress) {
		writeSuppressions(root, left)
	}
	const shown = suppress ? visible.filter(({ status }) => status === 'fixed') : visible
	const suppressed = suppress ? left.length : findings.length - visible.length
	const unused = suppress ? 0 : countSuppressions(suppressions) - suppressed

	return {
		output: json ? JSON.stringify(shown, null, 2) : report(shown, { suppressed, unused }),
		exitCode: left.length > 0 && !suppress ? 1 : 0,
	}
}

export const runCommand = async (root: string, args: string[]): Promise<Outcome> => {
	const options = readArguments(args)

	return options.help ? { output: HELP, exitCode: 0 } : check(root, options)
}
