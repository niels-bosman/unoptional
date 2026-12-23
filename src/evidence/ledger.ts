import type { Candidate } from '../candidates.ts'

/** What is known about one function, class constructor or component. */
export type Receiver = {
	key: string
	name: string | undefined
	file: string
	/** True when every use can be found by name: a declared function, a constructor or a private method. */
	isTraceable: boolean
	isComponent: boolean
	isExported: boolean
	/** Places in production code that use it. */
	uses: Set<string>
	/** Some use hides the arguments, for example `items.map(format)`. */
	isPassedAround: boolean
	/** Some use accepts any value at all, so TypeScript did not check what arrives. */
	isLeaked: boolean
}

export type Supply = {
	/** Places in production code that pass a value. */
	given: Set<string>
	/** The places among those that are JSX or a Vue template. */
	inMarkup: Set<string>
	isMissing: boolean
}

/**
 * Plain facts, keyed by declaration. Several projects can add to one ledger, ledgers can be merged, and
 * a ledger can move between threads. Nothing in it refers to a live compiler.
 */
export type Ledger = ReturnType<typeof createLedger>

type Relation = Map<string, Set<string>>

export const createLedger = () => ({
	candidates: new Map<string, Candidate>(),
	/** Candidate → who supplies it. */
	supplies: new Map<string, Supply>(),

	receivers: new Map<string, Receiver>(),
	/** Declaration → the receivers it declares. `const Chip = memo(ChipBase)` declares ChipBase again. */
	declared: new Map<string, Set<string>>() as Relation,
	/** Every name under which a receiver can be used, including the new name in `import { a as b }`. */
	names: new Set<string>(),
	typeNames: new Set<string>(),
	namespaceNames: new Set<string>(),
	/** Property names that production code reads, so `api.save` counts as a use of any `save` method. */
	accessedNames: new Set<string>(),

	/** Types that receive values TypeScript did not check. */
	distrusted: new Set<string>(),
	/** Type → the types it mentions. */
	mentions: new Map<string, Set<string>>() as Relation,
	/** Type → the receivers that take it as an argument. */
	arrivals: new Map<string, Set<string>>() as Relation,
	/** Exported type → its names. */
	exportedTypes: new Map<string, Set<string>>() as Relation,

	/** Files that some project loads. */
	loaded: new Set<string>(),
	/** Names used by code that no project loads or checks. */
	outsideNames: new Set<string>(),
	/** Modules whose exports are reachable as a whole, for example through `import('./page')`. */
	openModules: new Set<string>(),
	/** File → the files and declarations it exports again. */
	reexports: new Map<string, Set<string>>() as Relation,
})

export const relate = (relation: Relation, key: string, value: string) => {
	const values = relation.get(key)

	if (values) {
		values.add(value)
	} else {
		relation.set(key, new Set([value]))
	}
}

export const recordSupply = (
	{ supplies }: Ledger,
	candidate: string,
	kind: 'given' | 'markup' | 'test' | 'missing',
	site: string,
) => {
	const supply = supplies.get(candidate) ?? { given: new Set(), inMarkup: new Set(), isMissing: false }

	supply.isMissing ||= kind === 'missing'

	if (kind === 'given' || kind === 'markup') {
		supply.given.add(site)
	}

	if (kind === 'markup') {
		supply.inMarkup.add(site)
	}
	supplies.set(candidate, supply)
}

const mergeSets = <Value>(target: Set<Value>, source: Set<Value>) => {
	for (const value of source) {
		target.add(value)
	}
}

/** Adds the second value to the first: sets and maps are united, and one `true` is enough. */
const mergeInto = (target: any, source: any) => {
	for (const field of Object.keys(source)) {
		if (source[field] instanceof Set) {
			mergeSets(target[field], source[field])
		} else if (source[field] instanceof Map) {
			for (const [key, value] of source[field]) {
				const known = target[field].get(key)

				if (known === undefined) {
					target[field].set(key, value)
				} else if (value instanceof Set) {
					mergeSets(known, value)
				} else {
					mergeInto(known, value)
				}
			}
		} else if (typeof source[field] === 'boolean') {
			target[field] ||= source[field]
		}
	}
}

export const mergeLedgers = (ledgers: Ledger[]): Ledger => {
	const merged = createLedger()

	for (const ledger of ledgers) {
		mergeInto(merged, ledger)
	}

	return merged
}
