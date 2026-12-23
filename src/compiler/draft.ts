import type { ConfiguredProjectId, Snapshot } from 'typescript/sync'
import type { Session } from './project.ts'

export type Edit = { file: string; start: number; end: number }

const MAX_SINGLE_UPDATES = 25

const blank = (text: string, edits: Edit[]) =>
	edits.reduce(
		(current, { end, start }) =>
			current.slice(0, start) + current.slice(start, end).replaceAll(/[^\r\n]/g, ' ') + current.slice(end),
		text,
	)

export const createDraft = ({ read }: Session, original: Snapshot, project: ConfiguredProjectId) => {
	const texts = new Map<string, string>()
	const latest = { snapshot: original }

	const replace = (snapshot: Snapshot) => {
		if (latest.snapshot !== original) {
			latest.snapshot.dispose()
		}
		latest.snapshot = snapshot
	}

	const update = (files: Record<string, string>) => {
		replace(
			latest.snapshot.update({
				fileSystem: { kind: 'layer', files },
				fileNotifications: { changed: Object.keys(files) },
				ensurePrograms: [project],
			}),
		)
	}

	return {
		apply: (edits: Edit[]): Snapshot => {
			const wanted = new Map(
				[...Map.groupBy(edits, ({ file }) => file)].map(([file, own]) => [file, blank(read(file), own)]),
			)
			const reverted = [...texts.keys()]
				.filter(file => !wanted.has(file))
				.map((file): [string, string] => [file, read(file)])
			const changes = [...wanted, ...reverted].filter(([file, text]) => texts.get(file) !== text)
			const batches = changes.length > MAX_SINGLE_UPDATES ? [changes] : changes.map(change => [change])

			for (const batch of batches) {
				update(Object.fromEntries(batch))
			}

			for (const [file, text] of changes) {
				texts.set(file, text)
			}

			return latest.snapshot
		},
		close: () => {
			replace(original)
		},
	}
}
