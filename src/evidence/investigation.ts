import { followAll, relate, relatedTo, type Relation } from '../collections.ts'
import type { Workspace } from '../workspace.ts'
import type { Candidate } from './candidates.ts'
import { mergeIndexes, narrow, onlyNames, type Index } from './index-of-names.ts'
import { judge, recordNamesOutsideProjects, type Judgement, type Known } from './judge.ts'
import { createLedger, mergeInto, type Ledger } from './ledger.ts'
import { createReach } from './reach.ts'

export type Stage = 'link' | 'screen' | 'trust'

export type Focus = { index: Index; files: ReadonlySet<string>; types: ReadonlySet<string> }

export type Question = { schemas: boolean; about: 'everything' | { name: string } }

const byPlace = (a: Candidate, b: Candidate) => {
	if (a.file === b.file) {
		return a.start - b.start
	}

	return a.file < b.file ? -1 : 1
}

const reversed = (relation: Relation) => {
	const result: Relation = new Map()

	for (const [from, targets] of relation) {
		for (const to of targets) {
			relate(result, to, from)
		}
	}

	return result
}

const isUnnecessary = ({ reasonsToKeep }: Judgement) => reasonsToKeep.length === 0

type Inquiry = { index: Index; ledger: Ledger; workspace: Workspace; openCandidates: (known: Known) => Candidate[] }

const filesReachedBy = (candidates: Candidate[], ledger: Ledger) =>
	candidates.length > 0 ? createReach(ledger).filesAffectedBy(candidates.map(({ key }) => key)) : new Set<string>()

const focusOnNames = ({ index }: Inquiry): Focus => ({ index: onlyNames(index), files: new Set(), types: new Set() })

const focusOnValues = ({ index, ledger, openCandidates, workspace }: Inquiry): Focus => {
	recordNamesOutsideProjects({ index, ledger }, workspace)
	const candidates = openCandidates('names')
	const receivers = candidates.flatMap(candidate => (candidate.kind === 'parameter' ? [candidate.receiver] : []))
	const others = candidates.filter(({ kind }) => kind !== 'parameter')

	return {
		index: narrow(index, candidates, new Set(receivers)),
		files: filesReachedBy(others, ledger),
		types: new Set(),
	}
}

const focusOnTypes = ({ index, ledger, openCandidates }: Inquiry): Focus => {
	const { mentionsByType, receiversByArrivingType } = ledger.relations
	const properties = openCandidates('supplies').filter(candidate => candidate.kind === 'property')
	const mentioning = reversed(mentionsByType)
	const types = followAll(
		properties.flatMap(({ owners }) => owners),
		type => relatedTo(mentioning, type),
	)
	const receivers = new Set([...types].flatMap(type => [...relatedTo(receiversByArrivingType, type)]))

	return { index: narrow(index, [], receivers), files: filesReachedBy(properties, ledger), types }
}

const STAGES = [
	['link', focusOnNames],
	['screen', focusOnValues],
	['trust', focusOnTypes],
] as const

export const createInvestigation = (indexes: Index[], workspace: Workspace, { about, schemas }: Question) => {
	const index = mergeIndexes(indexes)
	const ledger = createLedger()
	const asked = [...index.candidates.values()]
		.filter(({ name }) => about === 'everything' || about.name === name)
		.toSorted(byPlace)

	const judgeAll = (known: Known) =>
		judge(asked, { index, known, ledger, schemas, workspace }).filter(
			judgement => about !== 'everything' || isUnnecessary(judgement),
		)

	const openCandidates = (known: Known) => judgeAll(known).map(({ candidate }) => candidate)

	return {
		stages: STAGES.map(([stage, focusOn]) => ({
			stage,
			focus: () => focusOn({ index, ledger, openCandidates, workspace }),
		})),
		add: (found: Ledger) => {
			mergeInto(ledger, found)
		},
		judge: () => judgeAll('everything'),
		reach: () => createReach(ledger),
	}
}
