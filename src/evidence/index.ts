import { addAll, listOf } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import type { Workspace } from '../workspace.ts'
import { recordCalls } from './calls.ts'
import { indexDeclarations } from './declarations.ts'
import { recordOutlines } from './file-outlines.ts'
import type { Focus, Stage } from './investigation.ts'
import { createLedger, type Ledger } from './ledger.ts'
import { recordModules, recordNamespaces } from './modules.ts'
import { recordSupplies } from './supplies.ts'
import { inProduction, surveyFile, type Survey } from './survey.ts'
import { recordMentions, recordUncheckedFlows } from './trust.ts'

export type { Candidate } from './candidates.ts'
export type { Index } from './index-of-names.ts'
export { createInvestigation, type Focus, type Question, type Stage } from './investigation.ts'
export type { Judgement } from './judge.ts'
export type { Ledger } from './ledger.ts'
export type { Reach } from './reach.ts'

type Scene = { project: Project; surveys: Survey[]; ledger: Ledger; focus: Focus }

const STAGES: Record<Stage, (scene: Scene) => void> = {
	link: ({ focus: { index }, ledger, project, surveys }) => {
		recordMentions(project, surveys, { index, ledger })
		recordNamespaces(project, surveys, { index, ledger })
	},
	screen: ({ focus: { files, index }, ledger, project, surveys }) => {
		const within = surveys.filter(({ file }) => files.has(file.fileName))

		recordCalls(project, surveys, { index, ledger })
		recordSupplies(project, within, { index, ledger })
	},
	trust: ({ focus: { files, index, types }, ledger, project, surveys }) => {
		const within = inProduction(surveys).filter(({ file }) => files.has(file.fileName))

		recordCalls(project, surveys, { index, ledger })
		recordUncheckedFlows(project, within, ledger, types)
	},
}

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
		survey: (project: Project, files: string[]) => {
			const ledger = createLedger()
			const surveys = surveysIn(project, files)

			addAll(ledger.marks.loadedFiles, project.fileNames)
			recordOutlines(project, surveys, ledger, workspace)
			recordModules(project, surveys, ledger, workspace)

			return { index: indexDeclarations(project, surveys, ledger), ledger }
		},
		record: (stage: Stage, project: Project, files: string[], focus: Focus): Ledger => {
			const ledger = createLedger()

			STAGES[stage]({ focus, ledger, project, surveys: surveysIn(project, files) })

			return ledger
		},
	}
}
