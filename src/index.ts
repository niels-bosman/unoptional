import { resolve } from 'node:path'
import type { CompilerName } from './compiler/index.ts'
import { openCrew } from './crew/index.ts'
import { judge } from './evidence/index.ts'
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
	const { root } = workspace
	const given = configs.map(config => resolve(root, config))
	const crew = await openCrew(workspace, given.length > 0 ? given : workspace.configs, { compiler, runExternalCode })

	try {
		const judgements = judge(await crew.gather(), workspace, { schemas })
		const unnecessary = judgements.filter(({ reasonsToKeep }) => reasonsToKeep.length === 0)
		const confirmed = new Set(await crew.confirm(unnecessary.map(({ candidate }) => candidate)))
		const reported = unnecessary.filter(({ candidate }) => confirmed.has(candidate))
		const findings = suppress(
			reported.map(judgement => describe(judgement, workspace)),
			suppressions,
		)

		if (!fix) {
			return findings
		}
		const wanted = reported.map(({ candidate }) => candidate).filter((_, at) => findings[at]?.status === 'fixable')
		const fixed = new Set(wanted.length === reported.length ? wanted : await crew.confirm(wanted))

		applyFixes([...fixed], root)

		return findings.map((finding, at): Finding => {
			const isFixed = reported.slice(at, at + 1).some(({ candidate }) => fixed.has(candidate))

			return finding.status === 'fixable' ? { ...finding, status: isFixed ? 'fixed' : 'manual' } : finding
		})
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
