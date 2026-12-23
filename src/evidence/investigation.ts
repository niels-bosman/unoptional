import type { Workspace } from '../workspace.ts'
import type { Candidate } from './candidates.ts'
import { mergeIndexes, type Index } from './index-of-names.ts'
import { judge, type Judgement, type Known } from './judge.ts'
import { createLedger, mergeInto, type Ledger } from './ledger.ts'
import { createReach, type FilesAffectedBy } from './reach.ts'
import { STAGES, STAGES_IN_ORDER, type Focus } from './stages.ts'

export type Overview = { index: Index; ledger: Ledger }

export type Question = { schemas: boolean; about: 'everything' | { name: string } }

export type Investigation = { judgements: Judgement[]; filesAffectedBy: FilesAffectedBy }

type Means = { workspace: Workspace; record: (focus: Focus) => Promise<Ledger[]> }

const byPlace = (a: Candidate, b: Candidate) => {
	if (a.file === b.file) {
		return a.start - b.start
	}

	return a.file < b.file ? -1 : 1
}

const isUnnecessary = ({ reasonsToKeep }: Judgement) => reasonsToKeep.length === 0

export const investigate = async (
	{ about, schemas }: Question,
	overviews: Overview[],
	{ record, workspace }: Means,
): Promise<Investigation> => {
	const index = mergeIndexes(overviews.map(overview => overview.index))
	const ledger = createLedger()
	const asked = [...index.candidates.values()]
		.filter(({ name }) => about === 'everything' || about.name === name)
		.toSorted(byPlace)

	const add = (found: Ledger[]) => {
		for (const part of found) {
			mergeInto(ledger, part)
		}
	}

	const judgeAll = (known: Known) =>
		judge(asked, { index, known, ledger, schemas, workspace }).filter(
			judgement => about !== 'everything' || isUnnecessary(judgement),
		)

	const openCandidates = (known: Known) => judgeAll(known).map(({ candidate }) => candidate)

	add(overviews.map(overview => overview.ledger))

	for (const stage of STAGES_IN_ORDER) {
		add(await record({ stage, ...STAGES[stage].focusOn({ index, ledger, openCandidates, workspace }) }))
	}

	return { judgements: judgeAll('everything'), filesAffectedBy: createReach(ledger) }
}
