import { memoize } from '../collections.ts'
import { fileOfKey } from '../syntax.ts'
import { UNKNOWN_FILE, type Ledger } from './ledger.ts'
import { EVERYTHING } from './module-links.ts'

type Spot = { file: string; name: string }
type Graph = ReturnType<typeof createGraph>
type Walk = ReturnType<typeof createWalk>

export type Reach = ReturnType<typeof createReach>

const isJavaScript = (file: string) => /\.[cm]?jsx?$/.test(file)

const createGraph = (ledgers: Ledger[]) => {
	const outlines = new Map(ledgers.flatMap(ledger => [...ledger.outlines]))
	const imports = [...outlines].flatMap(([file, outline]) =>
		outline.imports.flatMap(({ imported, local, targets }) =>
			targets.map(target => ({ file, imported, local, target })),
		),
	)
	const uses = [...outlines].flatMap(([file, { usedGlobals, usedMembers }]) => {
		const members = new Set(usedMembers)

		return usedGlobals.map(name => ({ file, name, isMember: members.has(name) }))
	})

	return {
		scripts: [...outlines.keys()].filter(isJavaScript),
		importersOf: Map.groupBy(imports, ({ target }) => target),
		usersOf: Map.groupBy(uses, ({ name }) => name),
		namesIn: (file: string) => outlines.get(file)?.names ?? [],
		globalsIn: memoize(
			(file: string) => file,
			file => new Set(outlines.get(file)?.globals),
		),
		dependentsIn: memoize(
			(file: string) => file,
			file => new Map(outlines.get(file)?.dependents),
		),
	}
}

const createWalk = ({ namesIn, scripts }: Graph) => {
	const affected = new Set(scripts)
	const reachedIn = memoize(
		(file: string) => file,
		() => new Set<string>(),
	)
	const fullyReached = new Set<string>()
	const queue: Spot[] = []

	const reach = (file: string, name: string) => {
		const reached = reachedIn(file)

		affected.add(file)

		if (!reached.has(name)) {
			reached.add(name)
			queue.push({ file, name })
		}
	}

	const reachAll = (file: string) => {
		if (!fullyReached.has(file)) {
			fullyReached.add(file)

			for (const name of namesIn(file)) {
				reach(file, name)
			}
		}
	}

	return { affected, queue, reach, reachAll }
}

const reachImporters = ({ file: target, name }: Spot, { importersOf }: Graph, { reach }: Walk) => {
	for (const { file, imported, local } of importersOf.get(target) ?? []) {
		if (imported === name || imported === EVERYTHING || name === EVERYTHING) {
			reach(file, local.startsWith(`export ${EVERYTHING} `) ? name : local)
		}
	}
}

const reachUsers = (global: string, { usersOf }: Graph, { reach, reachAll }: Walk) => {
	for (const { file, isMember } of usersOf.get(global) ?? []) {
		reach(file, global)

		if (isMember) {
			reachAll(file)
		}
	}
}

const visit = (spot: Spot, graph: Graph, walk: Walk) => {
	const { file, name } = spot

	for (const dependent of graph.dependentsIn(file).get(name) ?? []) {
		walk.reach(file, dependent)
	}

	if (graph.globalsIn(file).has(name)) {
		reachUsers(name, graph, walk)
	}
	reachImporters(spot, graph, walk)
}

export const createReach = (ledgers: Ledger[]) => {
	const graph = createGraph(ledgers)

	return {
		filesAffectedBy: (keys: string[]): ReadonlySet<string> => {
			const walk = createWalk(graph)

			reachImporters({ file: UNKNOWN_FILE, name: EVERYTHING }, graph, walk)

			for (const key of keys) {
				walk.reach(fileOfKey(key), key)
			}

			for (const spot of walk.queue) {
				visit(spot, graph, walk)
			}

			return walk.affected
		},
	}
}
