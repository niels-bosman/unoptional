import { checkAndFix, type Finding, type Settings, type Suppressions } from './checker.ts'

export { UsageError } from './errors.ts'
export type { Finding, Suppressions }

export type Options = {
	root: string
	configs?: string[]
	paths?: string[]
	schemas?: boolean
	tests?: boolean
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
	schemas = false,
	suppressions = {},
	tests = false,
}: Options): Settings => ({ cache, configs, fix, paths, root, schemas, since: null, suppressions, tests })

export const findUnnecessaryOptionals = async (options: Options): Promise<Finding[]> => {
	const { findings } = await checkAndFix(completeOptions(options))

	return findings
}
