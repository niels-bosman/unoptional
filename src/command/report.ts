import { styleText } from 'node:util'
import type { Finding, Report } from '../checker.ts'
import { SUPPRESSIONS } from '../suppressions.ts'

type Run = { isAccepting: boolean; suppressed: number; unused: number }

const FALLBACK = 'A fallback for a required value, such as `?? 1`, is never used and can go.'

const count = (amount: number, noun: string) => `${amount} ${noun}${amount === 1 ? '' : 's'}`
const countOptionals = (amount: number) => count(amount, 'unnecessary optional')
const countFiles = (findings: Finding[]) => count(new Set(findings.map(({ file }) => file)).size, 'file')

const good = (text: string) => `${styleText('green', '✔')} ${text}`
const bad = (text: string) => `${styleText('red', '✖')} ${styleText('bold', text)}`

const warn = (text: string) => `${styleText('yellow', '⚠')} ${styleText('bold', text)}`

const callersOf = ({ callers, kind }: Finding) => {
	const noun = kind === 'parameter' ? 'caller' : 'place'

	if (callers === 1) {
		return `the only ${noun} passes it`
	}

	return `${callers === 2 ? 'both' : `all ${callers}`} ${noun}s pass it`
}

const reasonFor = (finding: Finding) => {
	const { neededAt, neverPassed } = finding
	const [test = ''] = neededAt

	if (test !== '') {
		return `only tests ${neverPassed === '' ? 'leave it out' : `pass \`${neverPassed}\``}, as in ${test}`
	}

	return neverPassed === '' ? callersOf(finding) : `nobody passes \`${neverPassed}\``
}

const messageFor = (finding: Finding) => {
	const { advice, name, owner } = finding

	return `\`${name}\`${owner === '' ? '' : ` of \`${owner}\``}: ${advice}, ${reasonFor(finding)}`
}

const reportFile = ([file, findings]: [string, Finding[]]) => {
	const rows = findings.map(finding => ({
		kind: finding.status === 'manual' ? `${finding.kind} (by hand)` : finding.kind,
		level: finding.status === 'warning' ? 'warning' : 'error',
		message: messageFor(finding),
		place: `${finding.line}:${finding.column}`,
	}))
	const placeWidth = Math.max(...rows.map(({ place }) => place.length))
	const levelWidth = Math.max(...rows.map(({ level }) => level.length))
	const messageWidth = Math.max(...rows.map(({ message }) => message.length))
	const lines = rows.map(({ kind, level, message, place }) =>
		[
			`  ${styleText('dim', place.padStart(placeWidth))}`,
			styleText(level === 'error' ? 'red' : 'yellow', level.padEnd(levelWidth)),
			message.padEnd(messageWidth),
			styleText('dim', kind),
		].join('  '),
	)

	return [styleText('underline', file), ...lines, '']
}

const reportLeft = (left: Finding[]) => {
	const fixable = left.filter(({ status }) => status === 'fixable').length
	const manual = left.length - fixable
	const parts = [...(fixable > 0 ? [`${fixable} fixable`] : []), ...(manual > 0 ? [`${manual} by hand`] : [])]
	const pronoun = left.length === 1 ? 'it' : 'them'

	return [
		bad(`${countOptionals(left.length)} in ${countFiles(left)} (${parts.join(', ')})`),
		...(fixable > 0
			? [
					`  Run with --fix to make ${manual > 0 ? `${fixable} of them` : pronoun} required, and remove the checks that this makes useless.`,
				]
			: []),
		...(manual > 0 ? [`  ${FALLBACK}`] : []),
		'  If one must stay optional, put `// unoptional-ignore` on the line above it.',
	]
}

const reportWarnings = (warnings: Finding[]) => [
	warn(`${count(warnings.length, 'optional')} that only tests need`),
	'  Pass the value in those tests, then run with --fix.',
]

const reportChecks = ({ checksLeft, checksRemoved }: Report) => [
	...(checksRemoved > 0 ? [good(`Removed ${count(checksRemoved, 'useless check')}.`)] : []),
	...(checksLeft.length > 0
		? [
				warn(`${count(checksLeft.length, 'useless check')} left`),
				'  The new types say that this code is not needed, but look at it before you remove it.',
				...checksLeft.map(place => `  ${place}`),
			]
		: []),
]

const reportNothing = ({ isAccepting, suppressed }: Run) => {
	if (isAccepting) {
		return good(`Accepted ${countOptionals(suppressed)} in ${SUPPRESSIONS}. Only new ones are reported from now on.`)
	}

	return good(
		suppressed === 0
			? 'No unnecessary optionals found.'
			: `No new unnecessary optionals found. ${SUPPRESSIONS} accepts ${suppressed}.`,
	)
}

export const report = (checked: Report, run: Run) => {
	const { files, findings } = checked
	const fixed = findings.filter(({ status }) => status === 'fixed')
	const warnings = findings.filter(({ status }) => status === 'warning')
	const left = findings.filter(({ status }) => status !== 'fixed' && status !== 'warning')
	const isOutdated = left.length === 0 && run.unused > 0
	const seconds = (performance.now() / 1000).toFixed(1)

	return [
		...[
			...Map.groupBy(
				findings.filter(({ status }) => status !== 'fixed'),
				({ file }) => file,
			),
		].flatMap(reportFile),
		...(fixed.length > 0 ? [good(`Fixed ${countOptionals(fixed.length)} in ${countFiles(fixed)}.`)] : []),
		...reportChecks(checked),
		...(left.length > 0 ? reportLeft(left) : []),
		...(warnings.length > 0 ? reportWarnings(warnings) : []),
		...(left.length + warnings.length === 0 && (fixed.length === 0 || run.suppressed > 0) ? [reportNothing(run)] : []),
		...(isOutdated
			? [`  ${SUPPRESSIONS} accepts ${run.unused} more than there are. Run with --suppress to lower it.`]
			: []),
		styleText('dim', `Checked ${count(files, 'file')} in ${seconds}s.`),
	].join('\n')
}
