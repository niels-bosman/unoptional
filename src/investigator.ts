import type { Candidate } from './candidates.ts'
import type { Compiler } from './compiler.ts'
import { recordCalls } from './evidence/calls.ts'
import { recordDeclarations } from './evidence/declarations.ts'
import { createLedger, type Ledger } from './evidence/ledger.ts'
import { recordModules } from './evidence/modules.ts'
import { recordSupplies } from './evidence/supplies.ts'
import { recordTrust } from './evidence/trust.ts'
import type { Task } from './plan.ts'
import { surveyFile } from './survey.ts'
import { createVerifier } from './verify.ts'
import type { Workspace } from './workspace.ts'

/** Works through one group of tasks: first for evidence, later to test the candidates it led to. */
export type Investigator = {
	gather: () => Promise<Ledger>
	/** Returns the keys of candidates that cause a type error when they all become required. */
	findBreaking: (candidates: Candidate[]) => Promise<Set<string>>
}

type Group = { compiler: Compiler; workspace: Workspace; tasks: Task[]; listed: ReadonlySet<string> }

type Program = {
	files: ReadonlySet<string>
	verify: ReturnType<typeof createVerifier>
	/** How many candidates compiled in the last check. */
	accepted: number
}

export const createInvestigator = ({ compiler, listed, tasks, workspace }: Group): Investigator => {
	const programs: Program[] = []

	return {
		gather: async () => {
			const ledger = createLedger()
			const rest = new Set<string>()

			for (const task of tasks) {
				const project = compiler.open(task.config)
				const own = new Set(task.files)

				for (const file of project.fileNames) {
					if (task.takesRest && !listed.has(file) && !rest.has(file)) {
						rest.add(file)
						own.add(file)
					}
				}
				// Code can only use what is declared, so learn the declarations of every file in the project.
				const surveys = project
					.parse(project.fileNames.filter(file => own.has(file) || !ledger.loaded.has(file)))
					.map(file => surveyFile(file, workspace.isTest(file.fileName)))
				const read = surveys.filter(({ file }) => own.has(file.fileName))

				recordDeclarations(project, surveys, ledger)
				recordCalls(project, read, ledger)
				recordSupplies(project, read, ledger)
				recordTrust(project, read, ledger)
				recordModules(project, read, ledger, workspace)

				for (const file of project.fileNames) {
					ledger.loaded.add(file)
				}
				programs.push({
					files: new Set(project.fileNames),
					verify: createVerifier({
						files: read.map(({ file }) => file.fileName),
						open: edits => compiler.open(task.config, edits),
					}),
					accepted: 0,
				})
				project.dispose()
			}

			return ledger
		},
		findBreaking: async candidates => {
			const breaking = new Set<string>()

			for (const program of programs) {
				const present = candidates.filter(({ file, key }) => program.files.has(file) && !breaking.has(key))

				// What compiled together before still does, unless another project has dropped a part of it.
				if (present.length === program.accepted) {
					continue
				}
				const found = program.verify(present)

				program.accepted = present.length - found.size

				for (const { key } of found) {
					breaking.add(key)
				}
			}

			return breaking
		},
	}
}
