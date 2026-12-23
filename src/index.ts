import { pairsOf } from './collections.ts'
import type { CompilerName } from './compiler/index.ts'
import { openCrew } from './crew/index.ts'
import { describe, type Finding } from './finding.ts'
import { applyFixes } from './fix.ts'
import { suppress, type Suppressions } from './suppressions.ts'
import { openWorkspace } from './workspace.ts'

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
}: Options) => ({ compiler, configs, fix, root, runExternalCode, schemas, suppressions })

type Settings = ReturnType<typeof completeOptions>

const checkOnce = async (settings: Settings): Promise<Finding[]> => {
	const { compiler, configs, fix, runExternalCode, schemas, suppressions } = settings
	const workspace = openWorkspace(settings.root)
	const crew = await openCrew(workspace, { compiler, configs, runExternalCode })

	try {
		const { confirm, judgements } = await crew.investigate({ schemas, about: 'everything' })
		const reported = await confirm(judgements)
		const findings = suppress(
			reported.map(judgement => describe(judgement, workspace)),
			suppressions,
		)

		if (!fix) {
			return findings
		}
		const found = pairsOf(reported, findings)
		const wanted = found.filter(([, { status }]) => status === 'fixable').map(([judgement]) => judgement)
		const fixed = new Set(wanted.length === reported.length ? wanted : await confirm(wanted))

		applyFixes(
			[...fixed].map(({ candidate }) => candidate),
			workspace.root,
		)

		return found.map(([judgement, finding]): Finding =>
			finding.status === 'fixable' ? { ...finding, status: fixed.has(judgement) ? 'fixed' : 'manual' } : finding,
		)
	} finally {
		crew.close()
	}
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
