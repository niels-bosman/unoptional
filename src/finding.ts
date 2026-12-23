import { relative } from 'node:path'
import type { Judgement } from './evidence/index.ts'
import type { Workspace } from './workspace.ts'

export type Finding = {
	kind: 'parameter' | 'prop' | 'field' | 'schema'
	name: string
	file: string
	line: number
	column: number
	callers: number
	advice: string
	status: 'fixable' | 'fixed' | 'manual' | 'suppressed'
}

const kindOf = ({ candidate: { kind }, isOnlyMarkup }: Judgement) => {
	if (kind !== 'property') {
		return kind
	}

	return isOnlyMarkup ? 'prop' : 'field'
}

export const describe = (judgement: Judgement, { read, root }: Workspace): Finding => {
	const { candidate, callers } = judgement
	const { advice, file, name, rewrites, start } = candidate
	const before = read(file).slice(0, start)

	return {
		kind: kindOf(judgement),
		name,
		file: relative(root, file),
		line: before.split('\n').length,
		column: start - before.lastIndexOf('\n'),
		callers,
		advice,
		status: rewrites.length > 0 ? 'fixable' : 'manual',
	}
}
