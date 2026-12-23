import { existsSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { relative } from 'node:path'
import { openCompiler, type Compiler } from '../compiler/index.ts'
import { UsageError } from '../errors.ts'
import type { Workspace } from '../workspace.ts'
import { createMember, type Member } from './member.ts'
import type { Settings } from './messages.ts'
import { divide, type Share } from './share.ts'
import { startThread } from './thread.ts'

const MAX_MEMBERS = 8
const MEMORY_PER_FILE = { tsrs: 150_000, typescript: 650_000 }
const FILES_WORTH_A_MEMBER = 800
const COST_OF_OPENING = 150

const membersFor = (shares: Share[]) => {
	const cost = shares.reduce((sum, { files }) => sum + files.length + COST_OF_OPENING, 0)
	const cores = Math.max(1, Math.floor(availableParallelism() / 2))

	return Math.min(MAX_MEMBERS, cores, shares.length, Math.ceil(cost / FILES_WORTH_A_MEMBER))
}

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
	configs: string[],
	settings: Settings,
): Promise<{ members: Member[]; shares: Share[] }> => {
	const { read, root } = workspace
	const compiler = await openCompiler(settings.compiler, { root, read, runExternalCode: settings.runExternalCode })

	try {
		const programs = listPrograms(compiler, root, configs)
		const shares = divide(programs, [])
		const count = membersFor(shares)
		const maxOpenFiles = totalmem() / 2 / count / MEMORY_PER_FILE[settings.compiler]

		if (count === 1) {
			return { members: [createMember(compiler, workspace, { maxOpenFiles, programs })], shares }
		}
		compiler.close()

		return {
			members: Array.from({ length: count }, () => startThread({ ...settings, maxOpenFiles, programs, root })),
			shares,
		}
	} catch (error) {
		compiler.close()
		throw error
	}
}
