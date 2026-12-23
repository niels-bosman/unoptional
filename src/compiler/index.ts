import { join } from 'node:path'
import type { API } from 'typescript/sync'
import { createOpener, type Session } from './project.ts'

export type { Definition } from './symbols.ts'
export type { Edit, Project } from './project.ts'

export const COMPILERS = ['tsrs', 'typescript'] as const
export type CompilerName = (typeof COMPILERS)[number]
export type Compiler = Awaited<ReturnType<typeof openCompiler>>
export type Listing = { config: string; files: string[] }

const load = (name: CompilerName) => (name === 'tsrs' ? import('tsrs/sync') : import('typescript/sync'))

const listProjects = (api: API, configs: string[]) => {
	const seen = new Set<string>()

	const visit = (config: string): Listing[] => {
		if (seen.has(config)) {
			return []
		}
		seen.add(config)
		const { fileNames, projectReferences = [] } = api.parseConfigFile(config)
		const references = projectReferences.map(({ path }) =>
			path.endsWith('.json') ? path : join(path, 'tsconfig.json'),
		)

		return [...references.flatMap(visit), ...(fileNames.length > 0 ? [{ config, files: [...fileNames] }] : [])]
	}

	return configs.flatMap(visit)
}

export const openCompiler = async (name: CompilerName, { read, root, runExternalCode }: Omit<Session, 'api'>) => {
	const { API } = await load(name)
	const api = new API({ cwd: root, runExternalCode })

	return {
		list: (configs: string[]) => listProjects(api, configs),
		open: createOpener({ api, root, read, runExternalCode }),
		close: () => {
			api.close()
		},
	}
}
