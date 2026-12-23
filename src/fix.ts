import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import type { Candidate } from './candidates.ts'
import { UsageError } from './errors.ts'
import { BYTE_ORDER_MARK } from './workspace.ts'

/** The new text of one file. Throws when the file is no longer the one that was checked. */
const rewrite = (file: string, candidates: Candidate[], root: string) => {
	const bytes = readFileSync(file)
	const stored = bytes.toString()
	const mark = BYTE_ORDER_MARK.exec(stored)?.[0] ?? ''
	const text = stored.slice(mark.length)
	const edits = candidates.flatMap(({ fix, start }) => (fix.rewrite ? [{ ...fix.rewrite, from: start }] : []))
	const isAsChecked = edits.every(({ declaration, end, from }) => text.slice(from, end) === declaration)

	// Writing back a file in another encoding would damage it.
	if (!isAsChecked || !Buffer.from(stored).equals(bytes)) {
		throw new UsageError(
			`${relative(root, file)} changed during the check, or is not UTF-8. Stopped before writing. Run the command again.`,
		)
	}
	let result = mark
	let at = 0

	for (const { end, start, text: replacement } of edits.sort((a, b) => a.start - b.start)) {
		// An edit inside a default that is removed goes away with it.
		if (start >= at) {
			result += text.slice(at, start) + replacement
			at = end
		}
	}

	return result + text.slice(at)
}

/** Makes candidates required in the files on disk. Writes nothing unless every file can be written correctly. */
export const applyFixes = (candidates: Candidate[], root: string) => {
	const files = [...Map.groupBy(candidates, ({ file }) => file)].map(
		([file, own]) => [file, rewrite(file, own, root)] as const,
	)

	for (const [file, text] of files) {
		writeFileSync(file, text)
	}
}
