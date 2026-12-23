import { openCrew } from '../src/crew/index.ts'
import { describe } from '../src/finding.ts'
import { openWorkspace } from '../src/workspace.ts'

const [name = '', folder = '.'] = process.argv.slice(2)
const workspace = openWorkspace(folder)
const crew = await openCrew(workspace, { compiler: 'tsrs', configs: [], runExternalCode: true })

try {
	const { confirm, judgements: unnecessary } = await crew.investigate({ schemas: true, about: 'everything' })
	const confirmed = new Set((await confirm(unnecessary)).map(({ candidate }) => candidate.key))
	const { judgements } = await crew.investigate({ schemas: true, about: { name } })

	for (const judgement of judgements) {
		const { file, line } = describe(judgement, workspace)
		const { candidate, reasonsToKeep } = judgement
		const verdict = confirmed.has(candidate.key) ? 'reported' : 'TypeScript rejects the change'

		console.log(`${file}:${line} ${name}: ${reasonsToKeep.join(', ') || verdict}`)
	}
} finally {
	crew.close()
}
