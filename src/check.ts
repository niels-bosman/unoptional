import { pairsOf } from './collections.ts'
import { openCrew } from './crew/index.ts'
import { describe, type Finding } from './finding.ts'
import { applyFixes } from './fix.ts'
import type { Settings } from './settings.ts'
import { suppress } from './suppressions.ts'
import { openWorkspace } from './workspace.ts'

export const checkWithWorkers = async (settings: Settings): Promise<Finding[]> => {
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
