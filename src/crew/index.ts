import type { Candidate, Ledger } from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import { confirm, type LoadedShare } from './confirm.ts'
import { enlist } from './enlist.ts'
import type { Settings } from './messages.ts'
import { createQueue, type Queue } from './queue.ts'
import { divide, type Share } from './share.ts'

export type Crew = {
	gather: () => Promise<Ledger[]>
	confirm: (candidates: Candidate[]) => Promise<Candidate[]>
	close: () => void
}

const readAll = (queue: Queue, shares: Share[]) =>
	queue.run(
		shares.map(share => ({ share })),
		async (member, { share }): Promise<LoadedShare> => ({ ...share, loaded: new Set(await member.read(share)) }),
	)

const listUnlisted = (listed: Share[], read: LoadedShare[]) => {
	const loadedBy = new Map(read.map(({ config, loaded }) => [config, [...loaded]]))
	const configs = new Set(listed.map(({ config }) => config))
	const listings = [...configs].map(config => ({ config, files: loadedBy.get(config) ?? [] }))
	const claimed = listed.flatMap(({ files }) => files)

	return divide(listings, claimed).filter(({ files }) => files.length > 0)
}

export const openCrew = async (workspace: Workspace, configs: string[], settings: Settings): Promise<Crew> => {
	const { members, shares } = await enlist(workspace, configs, settings)
	const queue = createQueue(members)
	const loaded: LoadedShare[] = []

	return {
		gather: async () => {
			const listed = await readAll(queue, shares)
			const unlisted = await readAll(queue, listUnlisted(shares, listed))

			loaded.push(...listed, ...unlisted)

			return Promise.all(members.map(member => member.report()))
		},
		confirm: candidates =>
			confirm(candidates, loaded, async jobs => {
				const breaking = await queue.run(jobs, (member, job) => member.findBreaking(job.share, job.candidates))

				return breaking.flat()
			}),
		close: () => {
			for (const member of members) {
				member.close()
			}
		},
	}
}
