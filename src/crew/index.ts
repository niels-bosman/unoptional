import { claim, pairsOf } from '../collections.ts'
import { investigate, type Judgement, type Question } from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import { createConfirm } from './confirm.ts'
import { enlist } from './enlist.ts'
import type { Settings } from './messages.ts'
import { runAll, tasksOf, type Post } from './posts.ts'
import { sliceInto, type Share } from './share.ts'

export type Crew = {
	investigate: (question: Question) => Promise<Case>
	close: () => void
}

type Case = { judgements: Judgement[]; confirm: (judgements: Judgement[]) => Promise<Judgement[]> }
type SurveyedShare = Awaited<ReturnType<typeof surveyAll>>[number]['tasks'][number]

const surveyAll = (posts: Array<Post<Share>>) =>
	runAll(posts, async (member, { config, files }) => {
		const { loaded, overview } = await member.survey({ config, files })

		return { config, files, loaded: new Set(loaded), overview }
	})

const planUnlisted = (posts: Array<Post<SurveyedShare>>): Array<Post<Share>> => {
	const surveyed = tasksOf(posts)
	const loadedBy = new Map(surveyed.map(({ config, loaded }) => [config, [...loaded]]))
	const [, ...unlisted] = claim([surveyed.flatMap(({ files }) => files), ...loadedBy.values()])

	return posts.map(post => ({
		member: post.member,
		tasks: pairsOf([...loadedBy.keys()], unlisted).flatMap(([config, files]) => {
			const holders = posts.filter(({ tasks }) => tasks.some(task => task.config === config))
			const own = sliceInto(files, holders.length)[holders.indexOf(post)] ?? []

			return own.length > 0 ? [{ config, files: own }] : []
		}),
	}))
}

export const openCrew = async (workspace: Workspace, settings: Settings & { configs: string[] }): Promise<Crew> => {
	const posts = await enlist(workspace, settings)

	return {
		investigate: async question => {
			const listed = await surveyAll(posts)
			const unlisted = await surveyAll(planUnlisted(listed))
			const surveyed = pairsOf(listed, unlisted).map(([{ member, tasks }, { tasks: found }]) => ({
				member,
				tasks: [...tasks, ...found],
			}))
			const shares = surveyed.map(({ member, tasks }) => ({
				member,
				tasks: tasks.map(({ config, files }): Share => ({ config, files })),
			}))
			const investigation = await investigate(
				question,
				tasksOf(surveyed).map(({ overview }) => overview),
				{
					workspace,
					record: async focus =>
						(await Promise.all(shares.map(({ member, tasks }) => member.record(tasks, focus)))).flat(),
				},
			)

			return { judgements: investigation.judgements, confirm: createConfirm(surveyed, investigation) }
		},
		close: () => {
			for (const { member } of posts) {
				member.close()
			}
		},
	}
}
