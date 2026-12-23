import type { Member } from './member.ts'

export type Post<Task> = { member: Member; tasks: Task[] }

export const runAll = async <Task, Answer>(
	posts: Array<Post<Task>>,
	work: (member: Member, task: Task) => Promise<Answer>,
): Promise<Array<Post<Answer>>> =>
	Promise.all(
		posts.map(async ({ member, tasks }) => {
			const answers: Answer[] = []

			for (const task of tasks) {
				answers.push(await work(member, task))
			}

			return { member, tasks: answers }
		}),
	)

export const tasksOf = <Task>(posts: Array<Post<Task>>) => posts.flatMap(({ tasks }) => tasks)
