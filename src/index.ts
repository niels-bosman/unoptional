import { basename, resolve } from 'node:path'
import { checkWithCache } from './cache.ts'
import type { CompilerName } from './compilers.ts'
import type { Finding } from './finding.ts'
import { checkNatively } from './native.ts'
import type { Settings } from './settings.ts'
import type { Suppressions } from './suppressions.ts'
import { openWorkspace } from './workspace.ts'

const WATCHED =
	/^(?:tsconfig.*\.json|package\.json|package-lock\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|yarn\.lock|bun\.lockb?|deno\.lock)$/

export { UsageError } from './errors.ts'
export type { CompilerName, Finding, Suppressions }

export type Options = {
	root: string
	configs?: string[]
	schemas?: boolean
	runExternalCode?: boolean
	compiler?: CompilerName
	fix?: boolean
	cache?: boolean
	suppressions?: Suppressions
}

const completeOptions = ({
	cache = true,
	compiler = 'tsrs',
	configs = [],
	fix = false,
	root,
	runExternalCode = false,
	schemas = false,
	suppressions = {},
}: Options): Settings => ({ cache, compiler, configs, fix, root, runExternalCode, schemas, suppressions })

const watchedIn = ({ configs, root }: Settings): ReadonlySet<string> => {
	const workspace = openWorkspace(root)
	const named = [...workspace.listed].filter(file => WATCHED.test(basename(file)))

	return new Set([...workspace.sources, ...named, ...configs.map(config => resolve(root, config))])
}

const checkOnce = async (settings: Settings): Promise<Finding[]> => {
	const findings = await checkNatively(settings)

	if (findings) {
		return findings
	}
	const { checkWithWorkers } = await import('./check.ts')

	return checkWithWorkers(settings)
}

const checkUntilNothingIsFixed = async (settings: Settings, fixedBefore: Finding[]): Promise<Finding[]> => {
	const findings = await checkOnce(settings)
	const fixed = findings.filter(({ status }) => status === 'fixed')

	return fixed.length === 0
		? [...fixedBefore, ...findings]
		: checkUntilNothingIsFixed(settings, [...fixedBefore, ...fixed])
}

export const findUnnecessaryOptionals = (options: Options): Promise<Finding[]> => {
	const settings = completeOptions(options)

	if (settings.fix || !settings.cache) {
		return checkUntilNothingIsFixed(settings, [])
	}

	return checkWithCache(settings, watchedIn(settings), () => checkUntilNothingIsFixed(settings, []))
}
