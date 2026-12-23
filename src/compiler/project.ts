import { basename, dirname, join, relative } from 'node:path'
import type { API, Snapshot } from 'typescript/sync'
import { UsageError } from '../errors.ts'
import { createLookups, type Lookups } from './lookups.ts'

export type Edit = { file: string; start: number; end: number }

export type Project = Lookups & {
	fileNames: string[]
	withBlanks: <Answer>(edits: Edit[], use: (project: Project) => Answer) => Answer
}

export type Session = { api: API; root: string; read: (file: string) => string; runExternalCode: boolean }

const STRICTEST = {
	strict: true,
	noUncheckedIndexedAccess: true,
	noEmit: true,
	composite: false,
	incremental: false,
	declaration: false,
	skipLibCheck: true,
}

const strictVersionOf = (config: string) => join(dirname(config), `${basename(config, '.json')}.unoptional.json`)

const blank = (text: string, edits: Edit[]) =>
	edits.reduce(
		(current, { end, start }) =>
			current.slice(0, start) + current.slice(start, end).replaceAll(/[^\r\n]/g, ' ') + current.slice(end),
		text,
	)

const blankFiles = ({ read }: Session, edits: Edit[]): Record<string, string> =>
	Object.fromEntries([...Map.groupBy(edits, ({ file }) => file)].map(([file, own]) => [file, blank(read(file), own)]))

const projectIn = (session: Session, snapshot: Snapshot, config: string): Project => {
	const { api, root, runExternalCode } = session
	const project = snapshot.getConfiguredProject(strictVersionOf(config))
	const name = relative(root, config)

	if (!project) {
		throw new UsageError(`TypeScript cannot open ${name}.`)
	}
	const { id, program } = project
	const fileNames = program
		.getSourceFileNames()
		.filter(file => file.startsWith(`${root}/`) && !file.includes('/node_modules/') && !/\.d\.[cm]?ts$/.test(file))
	const mapperProblem = program.getConfigFileParsingDiagnostics().find(({ text }) => text.includes('content mapper'))

	if (!runExternalCode && fileNames.some(file => !/\.[cm]?[jt]sx?$/.test(file))) {
		throw new UsageError(
			`${name} uses content mappers, which run code from your dependencies. Pass --runExternalCode to allow that.`,
		)
	}

	if (runExternalCode && mapperProblem) {
		throw new UsageError(`${name}: ${mapperProblem.text}`)
	}

	return {
		...createLookups(api, project),
		fileNames,
		withBlanks: (edits, use) => {
			const files = blankFiles(session, edits)
			const edited = snapshot.update({
				fileSystem: { kind: 'layer', files },
				fileNotifications: { changed: Object.keys(files) },
				ensurePrograms: [id],
			})
			const answer = use(projectIn(session, edited, config))

			edited.dispose()

			return answer
		},
	}
}

export const createShelf = (session: Session) => {
	const opened: Snapshot[] = []

	const open = (config: string): Project => {
		const strictVersion = strictVersionOf(config)
		const content = JSON.stringify({ extends: `./${basename(config)}`, compilerOptions: STRICTEST })
		const latest = opened.at(-1)
		const request = {
			openProjects: [strictVersion],
			fileSystem: { kind: 'layer', files: { [strictVersion]: content } },
		} as const
		const snapshot = latest ? latest.update(request) : session.api.createSnapshot(request)

		opened.push(snapshot)

		return projectIn(session, snapshot, config)
	}

	const closeProjects = () => {
		for (const snapshot of opened.splice(0)) {
			snapshot.dispose()
		}
	}

	return { open, closeProjects }
}
