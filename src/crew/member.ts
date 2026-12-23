import { memoize } from '../collections.ts'
import type { Compiler, Program, Project } from '../compiler/index.ts'
import { createIndex, createRecorder, type Candidate, type Index, type Ledger } from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import type { Share } from './share.ts'
import { createFindBreaking, type KnownErrors } from './verifier.ts'

export type Surveyed = { loaded: string[]; index: Index }

export type Member = {
	survey: (share: Share) => Promise<Surveyed>
	learn: (index: Index) => Promise<void>
	read: (share: Share) => Promise<void>
	report: () => Promise<Ledger>
	findBreaking: (share: Share, candidates: Candidate[]) => Promise<string[]>
	close: () => void
}

export type Equipment = { programs: Program[]; maxOpenFiles: number }

const createOpen = (compiler: Compiler, { maxOpenFiles, programs }: Equipment) => {
	const programOf = new Map(programs.map(program => [program.config, program]))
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
		const project = compiler.open(programOf.get(config) ?? { config, files: [], isMerged: false })

		opened.set(config, project)

		return project
	}
}

export const createMember = (compiler: Compiler, workspace: Workspace, equipment: Equipment): Member => {
	const recorder = createRecorder(workspace)
	const known = { index: createIndex() }
	const open = createOpen(compiler, equipment)
	const errorsBefore = memoize(
		(config: string) => config,
		(): KnownErrors => new Map(),
	)

	return {
		survey: async ({ config, files }) => {
			const project = open(config)

			return { loaded: project.fileNames, index: recorder.survey(project, files) }
		},
		learn: async index => {
			known.index = index
		},
		read: async ({ config, files }) => {
			recorder.read(open(config), files, known.index)
		},
		report: async () => recorder.ledger,
		findBreaking: async ({ config, files }, candidates) =>
			createFindBreaking({ project: open(config), files, errorsBefore: errorsBefore(config), read: workspace.read })(
				candidates,
			),
		close: compiler.close,
	}
}
