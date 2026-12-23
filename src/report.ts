import type { Finding } from './index.ts'

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

const explain = ({ callers, hasDefault, kind }: Finding) => {
	const noun = kind === 'parameter' ? 'caller' : 'place'
	const who =
		callers === 1 ? `the only ${noun} passes it` : `${callers === 2 ? 'both' : `all ${callers}`} ${noun}s pass it`

	return `${who}${hasDefault ? ', so the default is never used' : ''}`
}

/** The findings as text for a terminal, one per line, in a form that editors turn into links. */
export const report = (findings: Finding[]) => {
	if (findings.length === 0) {
		return 'No unnecessary optionals found.'
	}
	const lines = findings.map(finding => {
		const { column, file, kind, line, name } = finding

		return `${file}:${line}:${column}  ${kind} \`${name}\` can be required: ${explain(finding)}`
	})

	return [...lines, '', `Found ${plural(findings.length, 'unnecessary optional')}.`].join('\n')
}
