import type { CompilerName } from './compilers.ts'
import type { Finding } from './finding.ts'
import { checkNatively } from './native.ts'
import type { Settings } from './settings.ts'
import type { Suppressions } from './suppressions.ts'

export { UsageError } from './errors.ts'
export type { CompilerName, Finding, Suppressions }

export type Options = {
	root: string
	configs?: string[]
	schemas?: boolean
	runExternalCode?: boolean
	compiler?: CompilerName
	fix?: boolean
	suppressions?: Suppressions
}

const completeOptions = ({
	compiler = 'tsrs',
	configs = [],
	fix = false,
	root,
	runExternalCode = false,
	schemas = false,
	suppressions = {},
}: Options): Settings => ({ compiler, configs, fix, root, runExternalCode, schemas, suppressions })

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

export const findUnnecessaryOptionals = (options: Options): Promise<Finding[]> =>
	checkUntilNothingIsFixed(completeOptions(options), [])
