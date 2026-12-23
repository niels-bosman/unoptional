import type { Compiler, Equipment } from '../compiler/index.ts'
import { createRecorder, type Candidate, type Focus, type Ledger, type Overview } from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import type { Share } from './share.ts'
import { findBreaking } from './verifier.ts'

export type Surveyed = { loaded: string[]; overview: Overview }

export type Member = {
	survey: (share: Share) => Promise<Surveyed>
	record: (shares: Share[], focus: Focus) => Promise<Ledger[]>
	findBreaking: (share: Share, candidates: Candidate[]) => Promise<string[]>
	close: () => void
}

export const createMember = (compiler: Compiler, workspace: Workspace, equipment: Equipment): Member => {
	const { read } = workspace
	const recorder = createRecorder(workspace)
	const projectOf = compiler.projectsOf(equipment)

	return {
		survey: async ({ config, files }) => {
			const project = projectOf(config)

			return { loaded: project.fileNames, overview: recorder.survey(project, files) }
		},
		record: async (shares, focus) =>
			shares.map(({ config, files }) => recorder.record(projectOf(config), files, focus)),
		findBreaking: async ({ config, files }, candidates) =>
			findBreaking({ project: projectOf(config), files, read }, candidates).map(({ key }) => key),
		close: compiler.close,
	}
}
