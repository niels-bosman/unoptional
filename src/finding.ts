export type Finding = {
	kind: 'parameter' | 'prop' | 'field' | 'schema'
	name: string
	file: string
	line: number
	column: number
	callers: number
	advice: string
	status: 'fixable' | 'fixed' | 'manual' | 'suppressed'
}
