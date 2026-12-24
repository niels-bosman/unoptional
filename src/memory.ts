import { totalmem } from 'node:os'

const MOST_WORTH_USING = 8e9

export const memoryToUse = () => {
	const total = Math.min(totalmem(), process.constrainedMemory() || Infinity)
	const free = Math.max(process.availableMemory(), total / 4)

	return Math.min(MOST_WORTH_USING, free / 2)
}
