import { parentPort, workerData } from 'node:worker_threads'
import { openCompiler } from './compiler.ts'
import { UsageError } from './errors.ts'
import { createInvestigator } from './investigator.ts'
import { openWorkspace } from './workspace.ts'

// The other side of `startWorker` in crew.ts: runs one investigator and answers one call at a time.
const { compiler: name, listed, root, runExternalCode, tasks } = workerData
// Several compilers run side by side, so each gets few threads of its own. More does not make it faster.
process.env.GOMAXPROCS ??= '2'
process.env.RAYON_NUM_THREADS ??= '2'

const workspace = openWorkspace(root)
const compiler = await openCompiler(name, { root: workspace.root, read: workspace.read, runExternalCode })
const investigator = createInvestigator({ compiler, listed, tasks, workspace })

parentPort!.on('message', async ({ method, argument }) => {
	if (method === 'close') {
		compiler.close()
		parentPort!.close()

		return
	}

	try {
		const answer = await investigator[method as 'findBreaking'](argument)

		parentPort!.postMessage({ answer })
	} catch (error) {
		parentPort!.postMessage({ error, isUsageError: error instanceof UsageError })
	}
})
