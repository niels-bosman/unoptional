import { check, type Finding, type Settings, type Suppressions } from './checker.ts'

export { UsageError } from './errors.ts'
export type { Finding, Suppressions }

export type Options = {
	root: string
	configs?: string[]
	paths?: string[]
	schemas?: boolean
	runExternalCode?: boolean
	fix?: boolean
	cache?: boolean
	suppressions?: Suppressions
}

const completeOptions = ({
	cache = true,
	configs = [],
	fix = false,
	paths = [],
	root,
	runExternalCode = false,
	schemas = false,
	suppressions = {},
}: Options): Settings => ({ cache, configs, fix, paths, root, runExternalCode, schemas, suppressions })

const checkUntilNothingIsFixed = async (settings: Settings, fixedBefore: Finding[]): Promise<Finding[]> => {
	const findings = await check(settings)
	const fixed = findings.filter(({ status }) => status === 'fixed')

	return fixed.length === 0
		? [...fixedBefore, ...findings]
		: checkUntilNothingIsFixed(settings, [...fixedBefore, ...fixed])
}

export const findUnnecessaryOptionals = (options: Options): Promise<Finding[]> =>
	checkUntilNothingIsFixed(completeOptions(options), [])
