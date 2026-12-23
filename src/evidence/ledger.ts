import { addAll, pairsOf, type Relation } from '../collections.ts'
import type { Candidate } from './candidates.ts'

export type Receiver = {
	key: string
	name: string
	file: string
	isTraceable: boolean
	isComponent: boolean
}

export type Ledger = ReturnType<typeof createLedger>

const relation = (): Relation => new Map()
const marks = () => new Set<string>()

export const createLedger = () => ({
	candidates: new Map<string, Candidate>(),
	receivers: new Map<string, Receiver>(),
	relations: {
		receiversByDeclaration: relation(),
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
		receiverNames: marks(),
		typeNames: marks(),
		namespaceNames: marks(),
		accessedNames: marks(),
		namesUsedOutside: marks(),
		loadedFiles: marks(),
		openModules: marks(),
	},
})

const mergeRelation = (target: Relation, source: Relation) => {
	for (const [from, to] of source) {
		const known = target.get(from) ?? new Set()

		addAll(known, to)
		target.set(from, known)
	}
}

const mergeInto = (merged: Ledger, ledger: Ledger) => {
	for (const [key, candidate] of ledger.candidates) {
		merged.candidates.set(key, candidate)
	}

	for (const [key, receiver] of ledger.receivers) {
		merged.receivers.set(key, receiver)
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
