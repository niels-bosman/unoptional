import {
	createInvestigation,
	type Candidate,
	type Focus,
	type Judgement,
	type Question,
	type Stage,
} from '../evidence/index.ts'
import type { Workspace } from '../workspace.ts'
import { createConfirm } from './confirm.ts'
import { enlist } from './enlist.ts'
import type { Settings } from './messages.ts'
import { runAll, tasksOf, type Post } from './posts.ts'
import { claim, sliceInto, type Share } from './share.ts'

export type Crew = {
	investigate: (question: Question) => Promise<Case>
	close: () => void
}

type Case = { judgements: Judgement[]; confirm: (candidates: Candidate[]) => Promise<Candidate[]> }
type SurveyedShare = Awaited<ReturnType<typeof surveyAll>>[number]['tasks'][number]

const surveyAll = (posts: Array<Post<Share>>) =>
	runAll(posts, async (member, { config, files }) => {
		const { loaded, ...found } = await member.survey({ config, files })

		return { ...found, config, files, loaded: new Set(loaded) }
	})

const planUnlisted = (posts: Array<Post<SurveyedShare>>): Array<Post<Share>> => {
	const surveyed = tasksOf(posts)
	const loadedBy = new Map(surveyed.map(({ config, loaded }) => [config, [...loaded]]))
	const unlisted = claim(
		[...loadedBy].map(([config, files]) => ({ config, files })),
		surveyed.flatMap(({ files }) => files),
	)

	return posts.map(post => ({
		member: post.member,
		tasks: unlisted.flatMap(({ config, files }) => {
			const holders = posts.filter(({ tasks }) => tasks.some(task => task.config === config))
			const own = sliceInto(files, holders.length)[holders.indexOf(post)] ?? []

			return own.length > 0 ? [{ config, files: own }] : []
		}),
	}))
}

export const openCrew = async (workspace: Workspace, configs: string[], settings: Settings): Promise<Crew> => {
	const posts = await enlist(workspace, configs, settings)

	const record = async (stage: Stage, focus: Focus, surveyed: Array<Post<Share>>) => {
		await Promise.all(posts.map(({ member }) => member.focus(focus)))

		return tasksOf(await runAll(surveyed, (member, { config, files }) => member.record(stage, { config, files })))
	}

	return {
		investigate: async question => {
			const listed = await surveyAll(posts)
			const unlisted = await surveyAll(planUnlisted(listed))
			const surveyed = listed.map(({ member, tasks }, at) => ({
				member,
				tasks: [...tasks, ...(unlisted[at]?.tasks ?? [])],
			}))
			const found = tasksOf(surveyed)
			const investigation = createInvestigation(
				found.map(({ index }) => index),
				workspace,
				question,
			)

			found.map(({ ledger }) => ledger).forEach(investigation.add)

			for (const { focus, stage } of investigation.stages) {
				const ledgers = await record(stage, focus(), surveyed)

				ledgers.forEach(investigation.add)
			}

			return { judgements: investigation.judge(), confirm: createConfirm(surveyed, investigation.reach()) }
		},
		close: () => {
			for (const { member } of posts) {
				member.close()
			}
		},
	}
}
