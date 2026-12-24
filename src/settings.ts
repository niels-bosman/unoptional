import type { Suppressions } from './suppressions.ts'

export type Settings = {
	root: string
	configs: string[]
	schemas: boolean
	runExternalCode: boolean
	fix: boolean
	suppressions: Suppressions
}
