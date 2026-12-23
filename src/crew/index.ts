import { createReach, mergeIndexes, type Candidate, type Evidence, type Index } from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import { createConfirm, type LoadedShare } from './confirm.ts'
import { enlist } from './enlist.ts'
import type { Settings } from './messages.ts'
import { createQueue, type Queue } from './queue.ts'
import { divide, MAX_FILES_PER_SHARE, type Share } from './share.ts'

export type Crew = {
	gather: () => Promise<Evidence>
	confirm: (candidates: Candidate[]) => Promise<Candidate[]>
	close: () => void
}

type SurveyedShare = LoadedShare & { index: Index }

const surveyAll = (queue: Queue, shares: Share[]) =>
	queue.run(
		shares.map(share => ({ share })),
		async (member, { share }): Promise<SurveyedShare> => {
			const { index, loaded } = await member.survey(share)

			return { ...share, index, loaded: new Set(loaded) }
		},
	)

const listUnlisted = (listed: Share[], surveyed: LoadedShare[]) => {
	const loadedBy = new Map(surveyed.map(({ config, loaded }) => [config, [...loaded]]))
	const configs = new Set(listed.map(({ config }) => config))
	const listings = [...configs].map(config => ({ config, files: loadedBy.get(config) ?? [] }))
	const claimed = listed.flatMap(({ files }) => files)

	return divide(listings, claimed, MAX_FILES_PER_SHARE).filter(({ files }) => files.length > 0)
}

export const openCrew = async (workspace: Workspace, configs: string[], settings: Settings): Promise<Crew> => {
	const { members, shares } = await enlist(workspace, configs, settings)
	const queue = createQueue(members)
	const loaded: LoadedShare[] = []
	const evidence: Evidence = { index: mergeIndexes([]), ledgers: [] }

	return {
		gather: async () => {
			const listed = await surveyAll(queue, shares)
			const unlisted = await surveyAll(queue, listUnlisted(shares, listed))
			const surveyed = [...listed, ...unlisted]

			loaded.push(...surveyed.map(({ config, files, loaded: names }) => ({ config, files, loaded: names })))
			evidence.index = mergeIndexes(surveyed.map(({ index }) => index))
			await Promise.all(members.map(member => member.learn(evidence.index)))
			await queue.run(
				surveyed.map(share => ({ share })),
				(member, { share }) => member.read({ config: share.config, files: share.files }),
			)
			evidence.ledgers = await Promise.all(members.map(member => member.report()))

			return evidence
		},
		confirm: candidates => {
			const confirm = createConfirm(loaded, createReach(evidence.ledgers), jobs =>
				queue.run(jobs, (member, job) => member.findBreaking(job.share, job.candidates)),
			)

			return confirm(candidates)
		},
		close: () => {
			for (const member of members) {
				member.close()
			}
		},
	}
}
