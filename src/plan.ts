import { availableParallelism } from 'node:os'

/** One project, and the files in it whose code this task reads for evidence. */
export type Task = {
	config: string
	files: string[]
	/** Also read files that the project loads but that no config lists. */
	takesRest: boolean
}
export type Plan = {
	/** Each group runs in one compiler. */
	groups: Task[][]
	/** Every file that some config lists. */
	listed: ReadonlySet<string>
}

const GROUPS = 8
const FILES_PER_TASK = 800
/** Opening a project costs about as much as reading this many files. */
const COST_OF_OPENING = 150

/** Half of the cores, because each compiler also uses a few threads itself. */
export const maxThreads = () => Math.max(1, Math.min(GROUPS, Math.floor(availableParallelism() / 2)))

/**
 * Divides the work. Every listed file belongs to the first project that lists it, so a file is always
 * read with the same config, and the result does not depend on the speed or size of the machine.
 */
export const plan = (projects: Array<{ config: string; files: string[] }>): Plan => {
	const listed = new Set<string>()
	const tasks = projects.flatMap(({ config, files }): Task[] => {
		const own = files.filter(file => !listed.has(file))

		for (const file of own) {
			listed.add(file)
		}
		const chunks = Array.from({ length: Math.max(1, Math.ceil(own.length / FILES_PER_TASK)) }, (_, index) =>
			own.slice(index * FILES_PER_TASK, (index + 1) * FILES_PER_TASK),
		)

		return chunks.map((chunk, index) => ({ config, files: chunk, takesRest: index === 0 }))
	})
	const total = tasks.reduce((sum, { files }) => sum + files.length + COST_OF_OPENING, 0)
	const count = Math.min(GROUPS, tasks.length, Math.ceil(total / FILES_PER_TASK))
	const groups = Array.from({ length: count }, () => ({ cost: 0, tasks: [] as Task[] }))

	for (const task of tasks.toSorted((a, b) => b.files.length - a.files.length)) {
		const lightest = groups.reduce((best, group) => (group.cost < best.cost ? group : best))

		lightest.tasks.push(task)
		lightest.cost += task.files.length + COST_OF_OPENING
	}

	return { groups: groups.map(group => group.tasks), listed }
}
