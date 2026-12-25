import type { CompilerName } from './compilers.ts'
import type { Suppressions } from './suppressions.ts'

export type Settings = {
	root: string
	configs: string[]
	schemas: boolean
	runExternalCode: boolean
	compiler: CompilerName
	fix: boolean
	cache: boolean
	suppressions: Suppressions
}
