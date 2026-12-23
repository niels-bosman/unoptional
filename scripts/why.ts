import { openCrew } from '../src/crew/index.ts'
import { judge } from '../src/evidence/index.ts'
import { describe } from '../src/finding.ts'
import { openWorkspace } from '../src/workspace.ts'

const [name = '', folder = '.'] = process.argv.slice(2)
const workspace = openWorkspace(folder)
const crew = await openCrew(workspace, workspace.configs, { compiler: 'tsrs', runExternalCode: true })

try {
	const judgements = judge(await crew.gather(), workspace, { schemas: true })
	const accepted = judgements.filter(({ reasonsToKeep }) => reasonsToKeep.length === 0)
	const confirmed = new Set(await crew.confirm(accepted.map(({ candidate }) => candidate)))

	for (const judgement of judgements.filter(({ candidate }) => candidate.name === name)) {
		const { file, line } = describe(judgement, workspace)
		const { candidate, reasonsToKeep } = judgement
		const verdict = confirmed.has(candidate) ? 'reported' : 'TypeScript rejects the change'

		console.log(`${file}:${line} ${name}: ${reasonsToKeep.join(', ') || verdict}`)
	}
} finally {
	crew.close()
}
