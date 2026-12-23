import { memoize } from '../collections.ts'
import type { Compiler } from '../compiler/index.ts'
import { createRecorder, type Candidate, type Ledger } from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import type { Share } from './share.ts'
import { createVerifier } from './verifier.ts'

export type Member = {
	read: (share: Share) => Promise<string[]>
	report: () => Promise<Ledger>
	findBreaking: (share: Share, candidates: Candidate[]) => Promise<string[]>
	close: () => void
}

export const createMember = (compiler: Compiler, workspace: Workspace): Member => {
	const recorder = createRecorder(workspace)
	const open = memoize(
		(config: string) => config,
		config => {
			const project = compiler.open(config)

			return { project, verifier: createVerifier(project) }
		},
	)

	return {
		read: async ({ config, files }) => {
			const { project } = open(config)

			recorder.read(project, files)

			return project.fileNames
		},
		report: async () => recorder.ledger,
		findBreaking: async ({ config, files }, candidates) => open(config).verifier.findBreaking(candidates, files),
		close: compiler.close,
	}
}
