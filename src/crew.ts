import { extname } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { Compiler, CompilerName } from './compiler.ts'
import { UsageError } from './errors.ts'
import { mergeLedgers } from './evidence/ledger.ts'
import { createInvestigator, type Investigator } from './investigator.ts'
import { maxThreads, type Plan, type Task } from './plan.ts'
import type { Workspace } from './workspace.ts'

export type Crew = Investigator & { close: () => void }
type Settings = { compiler: CompilerName; runExternalCode: boolean }

/** An investigator in a thread of its own. It starts on first use, so waiting groups cost nothing. */
const startWorker = (workerData: object): Crew => {
	let worker: Worker | undefined

	const call = async <Answer>(method: keyof Investigator, argument?: unknown): Promise<Answer> => {
		worker ??= new Worker(new URL(`./worker${extname(import.meta.url)}`, import.meta.url), { workerData })
		const { promise, reject, resolve } = Promise.withResolvers<Answer>()
		const running = worker

		running.once('error', reject)
		running.once('message', ({ answer, error, isUsageError }) => {
			running.off('error', reject)

			if (error) {
				reject(isUsageError ? new UsageError(error.message) : error)
			} else {
				resolve(answer)
			}
		})
		running.postMessage({ method, argument })

		return promise
	}

	return {
		gather: () => call('gather'),
		findBreaking: candidates => call('findBreaking', candidates),
		close: () => {
			worker?.postMessage({ method: 'close' })
		},
	}
}

/** Runs the plan. A small workspace stays in this thread, a large one is spread over several. */
export const openCrew = (
	{ groups, listed }: Plan,
	compiler: Compiler,
	workspace: Workspace,
	settings: Settings,
): Crew => {
	const members =
		groups.length === 1
			? [{ ...createInvestigator({ compiler, listed, tasks: groups[0]!, workspace }), close: () => {} }]
			: groups.map((tasks: Task[]) => startWorker({ ...settings, listed, root: workspace.root, tasks }))

	/** Asks every member, with a limited number of them at work at the same time. */
	const askAll = async <Answer>(ask: (member: Crew) => Promise<Answer>) => {
		const answers: Answer[] = []
		const waiting = members.entries()

		await Promise.all(
			Array.from({ length: maxThreads() }, async () => {
				for (const [index, member] of waiting) {
					answers[index] = await ask(member)
				}
			}),
		)

		return answers
	}

	return {
		gather: async () => mergeLedgers(await askAll(member => member.gather())),
		findBreaking: async candidates =>
			new Set((await askAll(member => member.findBreaking(candidates))).flatMap(keys => [...keys])),
		close: () => {
			for (const member of members) {
				member.close()
			}
		},
	}
}
