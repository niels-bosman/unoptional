import type { Finding } from '../checker.ts'
import { SUPPRESSIONS } from '../suppressions.ts'

type Suppressed = { suppressed: number; unused: number }

const callersOf = ({ callers, kind }: Finding) => {
	const noun = kind === 'parameter' ? 'caller' : 'place'

	if (callers === 1) {
		return `the only ${noun} passes it`
	}

	return `${callers === 2 ? 'both' : `all ${callers}`} ${noun}s pass it`
}

const count = (amount: number) => `${amount} unnecessary ${amount === 1 ? 'optional' : 'optionals'}`

const nextStep = (left: Finding[]) => {
	const fixable = left.filter(({ status }) => status === 'fixable').length

	if (fixable === 0) {
		return 'Change by hand.'
	}
	const pronoun = left.length === 1 ? 'it' : 'them'

	return `Add --fix to make ${fixable < left.length ? `${fixable} of them` : pronoun} required.`
}

const lineFor = (finding: Finding) => {
	const { advice, column, file, kind, line, name } = finding

	return `${file}:${line}:${column}  ${kind} \`${name}\`: ${advice}, ${callersOf(finding)}`
}

const reportLeft = (left: Finding[]) => [
	`Found ${count(left.length)}. ${nextStep(left)}`,
	'If one must stay optional, put `// unoptional-ignore` on the line above it.',
]

const reportSuppressed = ({ suppressed, unused }: Suppressed) => [
	...(suppressed > 0 ? [`No new ones. ${SUPPRESSIONS} accepts ${count(suppressed)}.`] : []),
	...(unused > 0 ? [`${SUPPRESSIONS} accepts ${unused} more than there are. Run with --suppress to lower it.`] : []),
]

const reportOutcome = (findings: Finding[], suppressed: number) => {
	if (findings.length > 0) {
		return ['A fallback for a required value, such as `?? 1`, is never used and can go.']
	}

	return suppressed === 0 ? ['No unnecessary optionals found.'] : []
}

export const report = (findings: Finding[], suppressed: Suppressed) => {
	const fixed = findings.filter(({ status }) => status === 'fixed')
	const left = findings.filter(({ status }) => status !== 'fixed')

	return [
		...left.map(lineFor),
		...(left.length > 0 ? [''] : []),
		...(fixed.length > 0 ? [`Fixed ${count(fixed.length)}.`] : []),
		...(left.length > 0 ? reportLeft(left) : []),
		...reportOutcome(findings, suppressed.suppressed),
		...(left.length === 0 ? reportSuppressed(suppressed) : []),
	].join('\n')
}
