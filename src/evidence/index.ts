import { addAll } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import type { Workspace } from '../workspace.ts'
import { recordCalls } from './calls.ts'
import { recordDeclarations } from './declarations.ts'
import { createLedger } from './ledger.ts'
import { recordModules } from './modules.ts'
import { recordSupplies } from './supplies.ts'
import { surveyFile } from './survey.ts'
import { recordTrust } from './trust.ts'

export type { Candidate } from './candidates.ts'
export { judge, type Judgement } from './judge.ts'
export type { Ledger } from './ledger.ts'

export const createRecorder = (workspace: Workspace) => {
	const ledger = createLedger()
	const { loadedFiles } = ledger.marks

	return {
		ledger,
		read: (project: Project, files: string[]) => {
			const own = new Set(files)
			const unknown = project.fileNames.filter(file => own.has(file) || !loadedFiles.has(file))
			const surveys = project.parse(unknown).map(file => surveyFile(file, workspace.isTest(file.fileName)))
			const read = surveys.filter(({ file }) => own.has(file.fileName))

			recordDeclarations(project, surveys, ledger)
			recordCalls(project, read, ledger)
			recordSupplies(project, read, ledger)
			recordTrust(project, read, ledger)
			recordModules(project, read, ledger, workspace)
			addAll(loadedFiles, project.fileNames)
		},
	}
}
