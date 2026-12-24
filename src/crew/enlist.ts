import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { relative, resolve } from 'node:path'
import { openCompiler, type Compiler, type Program } from '../compiler/index.ts'
import { UsageError } from '../errors.ts'
import { memoryToUse } from '../memory.ts'
import type { Workspace } from '../workspace.ts'
import { createMember } from './member.ts'
import type { Settings } from './messages.ts'
import type { Post } from './posts.ts'
import { COST_OF_OPENING, planFor, type Share } from './share.ts'
import { hire, startWorker } from './thread.ts'

const FILES_WORTH_A_MEMBER = 400
const MEMORY_PER_MEMBER = 2.5e9

const handsFor = (files: number, programs: number, memory: number) =>
	Math.min(
		availableParallelism(),
		Math.ceil((files + programs * COST_OF_OPENING) / FILES_WORTH_A_MEMBER),
		Math.max(1, Math.floor(memory / MEMORY_PER_MEMBER)),
	)

const countFiles = (programs: Program[]) => new Set(programs.flatMap(({ files }) => files)).size

const listPrograms = (compiler: Compiler, root: string, configs: string[]) => {
	const missing = configs.filter(config => !existsSync(config)).map(config => relative(root, config))

	if (missing.length > 0) {
		throw new UsageError(`${missing.join(', ')} does not exist.`)
	}
	const programs = compiler.list(configs)

	if (programs.length === 0) {
		throw new UsageError(`No tsconfig.json with files found in ${root}.`)
	}

	return programs
}

export const enlist = async (
	workspace: Workspace,
	{ configs: given, ...settings }: Settings & { configs: string[] },
): Promise<Array<Post<Share>>> => {
	const { listed, read, root, sources } = workspace
	const configs = given.length > 0 ? given.map(config => resolve(root, config)) : workspace.configs
	const memory = memoryToUse()
	const hands = given.length > 0 ? 0 : handsFor(sources.size, configs.length, memory)
	const waiting = Array.from({ length: hands > 1 ? hands : 0 }, startWorker)
	const compiler = await openCompiler(settings.compiler, { root, read, runExternalCode: settings.runExternalCode })

	try {
		const programs = listPrograms(compiler, root, configs)
		const plan = planFor(programs, handsFor(countFiles(programs), programs.length, memory))
		const share = memory / plan.length

		if (plan.length === 1) {
			return plan.map(tasks => ({ member: createMember(compiler, workspace, { memory: share, programs }), tasks }))
		}
		const files = [...listed].join('\0')

		compiler.close()

		return plan.map(tasks => {
			const own = programs.filter(({ config }) => tasks.some(task => task.config === config))
			const worker = waiting.pop() ?? startWorker()

			return { member: hire(worker, { ...settings, files, memory: share, programs: own, root }), tasks }
		})
	} catch (error) {
		compiler.close()
		throw error
	} finally {
		for (const worker of waiting) {
			void worker.terminate()
		}
	}
}
