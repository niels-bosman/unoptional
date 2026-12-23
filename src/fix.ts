import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import { UsageError } from './errors.ts'
import type { Candidate } from './evidence/index.ts'
import { BYTE_ORDER_MARK } from './workspace.ts'

const rewrite = (file: string, candidates: Candidate[], root: string) => {
	const bytes = readFileSync(file)
	const stored = bytes.toString()
	const [mark = ''] = BYTE_ORDER_MARK.exec(stored) ?? []
	const text = stored.slice(mark.length)
	const edits = candidates.flatMap(({ rewrites, start }) => rewrites.map(edit => ({ ...edit, from: start })))
	const isAsChecked = edits.every(({ declaration, end, from }) => text.slice(from, end) === declaration)
	const isUtf8 = Buffer.from(stored).equals(bytes)

	if (!isAsChecked || !isUtf8) {
		throw new UsageError(
			`${relative(root, file)} changed during the check, or is not UTF-8. Stopped before writing. Run the command again.`,
		)
	}
	let result = mark
	let done = 0

	for (const { end, start, text: replacement } of edits.toSorted((a, b) => a.start - b.start)) {
		const isInsideRemovedPart = start < done

		if (!isInsideRemovedPart) {
			result += text.slice(done, start) + replacement
			done = end
		}
	}

	return result + text.slice(done)
}

export const applyFixes = (candidates: Candidate[], root: string) => {
	const files = [...Map.groupBy(candidates, ({ file }) => file)].map(
		([file, own]) => [file, rewrite(file, own, root)] as const,
	)

	for (const [file, text] of files) {
		writeFileSync(file, text)
	}
}
