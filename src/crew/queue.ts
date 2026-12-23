import type { Member } from './member.ts'
import type { Share } from './share.ts'

type Job = { share: Share }

export type Queue = ReturnType<typeof createQueue>

export const createQueue = (members: Member[]) => {
	const hands = members.map(member => ({ member, opened: new Set<string>() }))

	return {
		run: async <Own extends Job, Answer>(
			jobs: Own[],
			work: (member: Member, job: Own) => Promise<Answer>,
		): Promise<Answer[]> => {
			const waiting = jobs.toSorted((a, b) => b.share.files.length - a.share.files.length)

			const take = (opened: ReadonlySet<string>) => {
				const at = waiting.findIndex(({ share }) => opened.has(share.config))

				return waiting.splice(Math.max(at, 0), 1)
			}

			const workOn = async ({ member, opened }: (typeof hands)[number]): Promise<Answer[]> => {
				const answers: Answer[] = []

				while (waiting.length > 0) {
					for (const job of take(opened)) {
						opened.add(job.share.config)
						answers.push(await work(member, job))
					}
				}

				return answers
			}

			return (await Promise.all(hands.map(workOn))).flat()
		},
	}
}
