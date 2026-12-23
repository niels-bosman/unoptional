import { memoize } from '../collections.ts'
import type { Compiler, Project } from '../compiler/index.ts'
import { createRecorder, type Candidate, type Ledger } from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import type { Share } from './share.ts'
import { createVerifier, type KnownErrors } from './verifier.ts'

export type Member = {
	read: (share: Share) => Promise<string[]>
	report: () => Promise<Ledger>
	findBreaking: (share: Share, candidates: Candidate[]) => Promise<string[]>
	close: () => void
}

const createOpen = (compiler: Compiler, maxOpenFiles: number) => {
	const opened = new Map<string, Project>()

	return (config: string) => {
		const files = [...opened.values()].reduce((sum, { fileNames }) => sum + fileNames.length, 0)
		const known = opened.get(config)

		if (known) {
			return known
		}

		if (files > maxOpenFiles) {
			opened.clear()
			compiler.closeProjects()
		}
		const project = compiler.open(config)

		opened.set(config, project)

		return project
	}
}

export const createMember = (compiler: Compiler, workspace: Workspace, maxOpenFiles: number): Member => {
	const recorder = createRecorder(workspace)
	const open = createOpen(compiler, maxOpenFiles)
	const errorsBefore = memoize(
		(config: string) => config,
		(): KnownErrors => new Map(),
	)

	return {
		read: async ({ config, files }) => {
			const project = open(config)

			recorder.read(project, files)

			return project.fileNames
		},
		report: async () => recorder.ledger,
		findBreaking: async ({ config, files }, candidates) =>
			createVerifier(open(config), errorsBefore(config)).findBreaking(candidates, files),
		close: compiler.close,
	}
}
