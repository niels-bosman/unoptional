import { addAll, listOf } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import type { Workspace } from '../workspace.ts'
import { indexDeclarations } from './declarations.ts'
import { recordOutlines } from './file-outlines.ts'
import type { Overview } from './investigation.ts'
import { createLedger, type Ledger } from './ledger.ts'
import { recordModules } from './modules.ts'
import { STAGES, type Focus } from './stages.ts'
import { surveyFile, type Survey } from './survey.ts'

export type { Candidate } from './candidates.ts'
export { investigate, type Investigation, type Overview, type Question } from './investigation.ts'
export type { Judgement } from './judge.ts'
export type { Ledger } from './ledger.ts'
export type { Focus } from './stages.ts'

export const createRecorder = (workspace: Workspace) => {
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
		survey: (project: Project, files: string[]): Overview => {
			const ledger = createLedger()
			const surveys = surveysIn(project, files)

			addAll(ledger.marks.loadedFiles, project.fileNames)
			recordOutlines(project, surveys, ledger, workspace)
			recordModules(project, surveys, ledger, workspace)

			return { index: indexDeclarations(project, surveys, ledger), ledger }
		},
		record: (project: Project, files: string[], { stage, ...scope }: Focus): Ledger => {
			const ledger = createLedger()

			STAGES[stage].record({ ...scope, ledger, project, surveys: surveysIn(project, files) })

			return ledger
		},
	}
}
