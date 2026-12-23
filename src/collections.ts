export type Relation = Map<string, Set<string>>

const NOTHING: ReadonlySet<string> = new Set()

export const relate = (relation: Relation, from: string, to: string) => {
	const known = relation.get(from) ?? new Set()

	relation.set(from, known.add(to))
}

export const relatedTo = (relation: Relation, from: string) => relation.get(from) ?? NOTHING

export const addAll = <Item>(target: Set<Item>, items: Iterable<Item>) => {
	for (const item of items) {
		target.add(item)
	}
}

export const followAll = (starts: Iterable<string>, next: (from: string) => Iterable<string>) => {
	const reached = new Set(starts)

	for (const from of reached) {
		addAll(reached, next(from))
	}

	return reached
}

export const listOf = <Item>(item: Item): Array<NonNullable<Item>> => (item == null ? [] : [item])

export const pairsOf = <Item, Answer>(items: readonly Item[], answers: readonly Answer[]) =>
	items.flatMap((item, at) => listOf(answers[at]).map((answer): [Item, NonNullable<Answer>] => [item, answer]))

export const claim = (lists: string[][]) => {
	const taken = new Set<string>()

	return lists.map(list => {
		const own = list.filter(item => !taken.has(item))

		addAll(taken, own)

		return own
	})
}

export const memoize = <Input, Answer>(keyOf: (input: Input) => unknown, compute: (input: Input) => Answer) => {
	const answers = new Map<unknown, { answer: Answer }>()

	return (input: Input): Answer => {
		const key = keyOf(input)
		const known = answers.get(key) ?? { answer: compute(input) }

		answers.set(key, known)

		return known.answer
	}
}
