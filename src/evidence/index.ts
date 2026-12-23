import { addAll, listOf } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import type { Workspace } from '../workspace.ts'
import { recordCalls } from './calls.ts'
import { indexDeclarations } from './declarations.ts'
import { recordOutlines } from './file-outlines.ts'
import type { Index } from './index-of-names.ts'
import { createLedger } from './ledger.ts'
import { recordModules } from './modules.ts'
import { recordSupplies } from './supplies.ts'
import { surveyFile, type Survey } from './survey.ts'
import { recordTrust } from './trust.ts'

export type { Candidate } from './candidates.ts'
export { createIndex, mergeIndexes, type Index } from './index-of-names.ts'
export { judge, type Judgement } from './judge.ts'
export type { Evidence, Ledger } from './ledger.ts'
export { createReach, type Reach } from './reach.ts'

export const createRecorder = (workspace: Workspace) => {
	const ledger = createLedger()
	const surveysOf = new WeakMap<Project, Map<string, Survey>>()

	const surveysIn = (project: Project, files: string[]): Survey[] => {
		const known = surveysOf.get(project) ?? new Map<string, Survey>()
		const loaded = new Set(project.fileNames)
		const unknown = project.parse(files.filter(file => loaded.has(file) && !known.has(file)))

		surveysOf.set(project, known)

		for (const file of unknown) {
			known.set(file.fileName, surveyFile(file, workspace.isTest(file.fileName)))
		}

		return files.flatMap(file => listOf(known.get(file)))
	}

	return {
		ledger,
		survey: (project: Project, files: string[]): Index => {
			addAll(ledger.marks.loadedFiles, project.fileNames)

			return indexDeclarations(project, surveysIn(project, files), ledger)
		},
		read: (project: Project, files: string[], index: Index) => {
			const surveys = surveysIn(project, files)

			recordCalls(project, surveys, { index, ledger })
			recordSupplies(project, surveys, { index, ledger })
			recordTrust(project, surveys, { index, ledger })
			recordOutlines(project, surveys, ledger, workspace)
			recordModules(project, surveys, { index, ledger }, workspace)
		},
	}
}
