import { join } from 'node:path'
import type { API } from 'typescript/sync'
import { mergePrograms, type ParsedConfig, type Program } from './programs.ts'
import { createShelf, type Session } from './project.ts'

export type { Definition } from './symbols.ts'
export type { Program } from './programs.ts'
export type { Edit } from './draft.ts'
export type { Problem } from './problems.ts'
export type { Project } from './project.ts'

export const COMPILERS = ['tsrs', 'typescript'] as const
export type CompilerName = (typeof COMPILERS)[number]
export type Compiler = Awaited<ReturnType<typeof openCompiler>>
export type Equipment = { programs: Program[]; memory: number }

const MEMORY_PER_FILE = { tsrs: 150_000, typescript: 650_000 }

const load = (name: CompilerName) => (name === 'tsrs' ? import('tsrs/sync') : import('typescript/sync'))

const listPrograms = (api: API, configs: string[], read: Session['read']): Program[] => {
	const seen = new Set<string>()

	const visit = (config: string): ParsedConfig[] => {
		if (seen.has(config)) {
			return []
		}
		seen.add(config)
		const { fileNames, options, projectReferences = [] } = api.parseConfigFile(config)
		const references = projectReferences.map(({ path }) =>
			path.endsWith('.json') ? path : join(path, 'tsconfig.json'),
		)

		return [...references.flatMap(visit), ...(fileNames.length > 0 ? [{ config, files: [...fileNames], options }] : [])]
	}

	return mergePrograms(configs.flatMap(visit), read)
}

export const openCompiler = async (name: CompilerName, { read, root, runExternalCode }: Omit<Session, 'api'>) => {
	const { API } = await load(name)
	const api = new API({ cwd: root, runExternalCode })

	return {
		list: (configs: string[]) => listPrograms(api, configs, read),
		projectsOf: ({ memory, programs }: Equipment) =>
			createShelf({ api, root, read, runExternalCode }, { programs, maxOpenFiles: memory / MEMORY_PER_FILE[name] }),
		close: () => {
			api.close()
		},
	}
}
