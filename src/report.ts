import type { Finding } from './index.ts'

const callersOf = ({ callers, kind }: Finding) => {
	const noun = kind === 'parameter' ? 'caller' : 'place'

	return callers === 1 ? `the only ${noun} passes it` : `${callers === 2 ? 'both' : `all ${callers}`} ${noun}s pass it`
}

const count = ({ length }: Finding[]) => `${length} unnecessary ${length === 1 ? 'optional' : 'optionals'}`

const nextStep = (left: Finding[]) => {
	const fixable = left.filter(({ status }) => status === 'fixable').length

	if (fixable === 0) {
		return 'Change by hand.'
	}

	return `Add --fix to make ${fixable < left.length ? `${fixable} of them` : left.length === 1 ? 'it' : 'them'} required.`
}

/**
 * The findings as text: one line each, with the place, the change and the reason, in a form that editors
 * turn into links. The last lines say what to do next. Coding agents read this too, so it stays short.
 */
export const report = (findings: Finding[]) => {
	if (findings.length === 0) {
		return 'No unnecessary optionals found.'
	}
	const fixed = findings.filter(({ status }) => status === 'fixed')
	const left = findings.filter(({ status }) => status !== 'fixed')
	const lines = left.map(finding => {
		const { advice, column, file, kind, line, name } = finding

		return `${file}:${line}:${column}  ${kind} \`${name}\`: ${advice}, ${callersOf(finding)}`
	})

	if (left.length > 0) {
		lines.push('')
	}

	if (fixed.length > 0) {
		lines.push(`Fixed ${count(fixed)}.`)
	}

	if (left.length > 0) {
		lines.push(
			`Found ${count(left)}. ${nextStep(left)}`,
			'To keep one, put `// unoptional-ignore` on the line above it.',
		)
	}
	lines.push('A fallback for a required value, such as `?? 1`, is never used and can go.')

	return lines.join('\n')
}
