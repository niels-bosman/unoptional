import { basename, dirname, join, relative } from 'node:path'
import type { API, Diagnostic, Snapshot } from 'typescript/sync'
import { UsageError } from '../errors.ts'
import { createDraft, type Edit } from './draft.ts'
import { createLookups, type Lookups } from './lookups.ts'
import type { Program } from './programs.ts'

export type Project = Lookups & {
	fileNames: string[]
	declarationFiles: string[]
	errorsWithout: (edits: Edit[], names: string[]) => readonly Diagnostic[]
	closeDraft: () => void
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

const isDeclarationFile = (file: string) => /\.d\.[cm]?ts$/.test(file)

const projectIn = (session: Session, snapshot: Snapshot, config: string): Project => {
	const { api, root, runExternalCode } = session
	const project = snapshot.getConfiguredProject(strictVersionOf(config))
	const name = relative(root, config)

	if (!project) {
		throw new UsageError(`TypeScript cannot open ${name}.`)
	}
	const { id, program } = project
	const draft = createDraft(session, snapshot, id)
	const ownFiles = program
		.getSourceFileNames()
		.filter(file => file.startsWith(`${root}/`) && !file.includes('/node_modules/'))
	const fileNames = ownFiles.filter(file => !isDeclarationFile(file))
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
		declarationFiles: ownFiles.filter(isDeclarationFile),
		errorsWithout: (edits, names) => {
			const edited = draft.apply(edits).getConfiguredProject(strictVersionOf(config))

			return edited && names.length > 0 ? edited.program.getSemanticDiagnostics(names) : []
		},
		closeDraft: draft.close,
	}
}

export const createShelf = (session: Session) => {
	const opened: Snapshot[] = []
	const projects: Project[] = []

	const open = ({ config, files, isMerged }: Program): Project => {
		const strictVersion = strictVersionOf(config)
		const content = JSON.stringify({
			extends: `./${basename(config)}`,
			compilerOptions: STRICTEST,
			...(isMerged ? { files, include: [] } : {}),
		})
		const latest = opened.at(-1)
		const request = {
			openProjects: [strictVersion],
			fileSystem: { kind: 'layer', files: { [strictVersion]: content } },
		} as const
		const snapshot = latest ? latest.update(request) : session.api.createSnapshot(request)

		opened.push(snapshot)
		const project = projectIn(session, snapshot, config)

		projects.push(project)

		return project
	}

	const closeProjects = () => {
		for (const { closeDraft } of projects.splice(0)) {
			closeDraft()
		}

		for (const snapshot of opened.splice(0)) {
			snapshot.dispose()
		}
	}

	return { open, closeProjects }
}
