import { basename, dirname, join, relative } from 'node:path'
import type { API, Snapshot } from 'typescript/sync'
import { memoize } from '../collections.ts'
import { UsageError } from '../errors.ts'
import { isDeclarationFile, isJson, isScript } from '../file-names.ts'
import { createDraft, type Edit } from './draft.ts'
import { createLookups, type Lookups } from './lookups.ts'
import { createBaseline, type Baseline, type Problem } from './problems.ts'
import type { Program } from './programs.ts'

export type Project = Lookups & {
	fileNames: string[]
	declarationFiles: string[]
	problemsAfter: (edits: Edit[], files: string[]) => Problem[]
}

export type Session = { api: API; root: string; read: (file: string) => string; runExternalCode: boolean }
export type Room = { programs: Program[]; maxOpenFiles: number }

type Opened = { project: Project; closeDraft: () => void }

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

const openIn = (session: Session, snapshot: Snapshot, config: string, onlyNew: Baseline): Opened => {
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

	if (!runExternalCode && !fileNames.every(file => isScript(file) || isJson(file))) {
		throw new UsageError(
			`${name} uses content mappers, which run code from your dependencies. Pass --runExternalCode to allow that.`,
		)
	}

	if (runExternalCode && mapperProblem) {
		throw new UsageError(`${name}: ${mapperProblem.text}`)
	}

	const problemsAfter = (edits: Edit[], files: string[]) => {
		const edited = draft.apply(edits).getConfiguredProject(strictVersionOf(config))
		const errors = edited && files.length > 0 ? edited.program.getSemanticDiagnostics(files) : []

		return onlyNew(errors, file => program.getSemanticDiagnostics([file]))
	}

	return {
		project: {
			...createLookups(api, project),
			fileNames,
			declarationFiles: ownFiles.filter(isDeclarationFile),
			problemsAfter: (edits, files) => (edits.length > 0 ? problemsAfter(edits, files) : []),
		},
		closeDraft: draft.close,
	}
}

export const createShelf = (session: Session, { maxOpenFiles, programs }: Room) => {
	const programOf = new Map(programs.map(program => [program.config, program]))
	const baselineOf = memoize((config: string) => config, createBaseline)
	const snapshots: Snapshot[] = []
	const opened = new Map<string, Opened>()

	const openSnapshot = (config: string) => {
		const strictVersion = strictVersionOf(config)
		const { files = [], isMerged = false } = programOf.get(config) ?? {}
		const content = JSON.stringify({
			extends: `./${basename(config)}`,
			compilerOptions: STRICTEST,
			...(isMerged ? { files, include: [] } : {}),
		})
		const latest = snapshots.at(-1)
		const request = {
			openProjects: [strictVersion],
			fileSystem: { kind: 'layer', files: { [strictVersion]: content } },
		} as const
		const snapshot = latest ? latest.update(request) : session.api.createSnapshot(request)

		snapshots.push(snapshot)

		return snapshot
	}

	const makeRoom = () => {
		const files = [...opened.values()].reduce((sum, { project }) => sum + project.fileNames.length, 0)

		if (files <= maxOpenFiles) {
			return
		}

		for (const { closeDraft } of opened.values()) {
			closeDraft()
		}
		opened.clear()

		for (const snapshot of snapshots.splice(0)) {
			snapshot.dispose()
		}
	}

	return (config: string): Project => {
		const known = opened.get(config)

		if (known) {
			return known.project
		}
		makeRoom()
		const found = openIn(session, openSnapshot(config), config, baselineOf(config))

		opened.set(config, found)

		return found.project
	}
}
