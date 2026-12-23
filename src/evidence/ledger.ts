import { addAll, pairsOf, type Relation } from '../collections.ts'
import type { Index } from './index-of-names.ts'

export const UNKNOWN_FILE = 'unknown'

export type FileOutline = {
	imports: Array<{ local: string; imported: string; targets: string[] }>
	names: string[]
	dependents: Array<[name: string, dependents: string[]]>
	globals: string[]
	usedGlobals: string[]
	usedMembers: string[]
}

const relation = (): Relation => new Map()
const marks = () => new Set<string>()

export type Ledger = ReturnType<typeof createLedger>
export type Records = { index: Index; ledger: Ledger }
export type Evidence = { index: Index; ledgers: Ledger[] }

export const createLedger = () => ({
	outlines: new Map<string, FileOutline>(),
	relations: {
		receiversByArrivingType: relation(),
		usesByReceiver: relation(),
		suppliersByCandidate: relation(),
		markupSuppliersByCandidate: relation(),
		mentionsByType: relation(),
		namesByExportedType: relation(),
		reexportsByFile: relation(),
	},
	marks: {
		omittedCandidates: marks(),
		exportedReceivers: marks(),
		passedAroundReceivers: marks(),
		leakedReceivers: marks(),
		distrustedTypes: marks(),
		accessedNames: marks(),
		namesUsedOutside: marks(),
		loadedFiles: marks(),
		openModules: marks(),
	},
})

export const mergeRelation = (target: Relation, source: Relation) => {
	for (const [from, to] of source) {
		const known = target.get(from) ?? new Set()

		addAll(known, to)
		target.set(from, known)
	}
}

const mergeInto = (merged: Ledger, ledger: Ledger) => {
	for (const [file, outline] of ledger.outlines) {
		merged.outlines.set(file, outline)
	}

	for (const [target, source] of pairsOf(Object.values(merged.relations), Object.values(ledger.relations))) {
		mergeRelation(target, source)
	}

	for (const [target, source] of pairsOf(Object.values(merged.marks), Object.values(ledger.marks))) {
		addAll(target, source)
	}

	return merged
}

export const mergeLedgers = (ledgers: Ledger[]) => ledgers.reduce(mergeInto, createLedger())
