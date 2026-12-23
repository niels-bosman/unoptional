import type { API, APIRequestGenerator } from 'typescript/sync'

const REQUESTS_PER_MESSAGE = 10_000

export type Ask = ReturnType<typeof createAsk>

export const createAsk =
	(api: API) =>
	<Item, Answer>(items: readonly Item[], request: (item: Item) => APIRequestGenerator<Answer>): Answer[] => {
		const starts = Array.from({ length: Math.ceil(items.length / REQUESTS_PER_MESSAGE) }, (_, at) => at)

		return starts
			.map(at => at * REQUESTS_PER_MESSAGE)
			.flatMap(start => api.batch(...items.slice(start, start + REQUESTS_PER_MESSAGE).map(request)))
	}
