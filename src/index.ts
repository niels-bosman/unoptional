import type { Finding } from './finding.ts'
import { checkOnce } from './native.ts'
import type { Settings } from './settings.ts'
import type { Suppressions } from './suppressions.ts'

export { UsageError } from './errors.ts'
export type { Finding, Suppressions }

export type Options = {
	root: string
	configs?: string[]
	schemas?: boolean
	runExternalCode?: boolean
	fix?: boolean
	suppressions?: Suppressions
}

const completeOptions = ({
	configs = [],
	fix = false,
	root,
	runExternalCode = false,
	schemas = false,
	suppressions = {},
}: Options): Settings => ({ configs, fix, root, runExternalCode, schemas, suppressions })

const checkUntilNothingIsFixed = async (settings: Settings, fixedBefore: Finding[]): Promise<Finding[]> => {
	const findings = await checkOnce(settings)
	const fixed = findings.filter(({ status }) => status === 'fixed')

	return fixed.length === 0
		? [...fixedBefore, ...findings]
		: checkUntilNothingIsFixed(settings, [...fixedBefore, ...fixed])
}

export const findUnnecessaryOptionals = (options: Options): Promise<Finding[]> =>
	checkUntilNothingIsFixed(completeOptions(options), [])
