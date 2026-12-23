import { followAll, relate, relatedTo, type Relation } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import type { Workspace } from '../workspace.ts'
import { recordCalls } from './calls.ts'
import type { Candidate } from './candidates.ts'
import { narrow, onlyNames, type Index } from './index-of-names.ts'
import { recordNamesOutsideProjects, type Known } from './judge.ts'
import type { Ledger } from './ledger.ts'
import { recordNamespaces } from './modules.ts'
import { createReach } from './reach.ts'
import { recordSupplies } from './supplies.ts'
import { inProduction, type Survey } from './survey.ts'
import { recordMentions, recordUncheckedFlows } from './trust.ts'

type Scope = { index: Index; files: ReadonlySet<string>; types: ReadonlySet<string> }
type Progress = { index: Index; ledger: Ledger; workspace: Workspace; openCandidates: (known: Known) => Candidate[] }
type Scene = Scope & { project: Project; surveys: Survey[]; ledger: Ledger }
type Stage = { focusOn: (progress: Progress) => Scope; record: (scene: Scene) => void }

export type StageName = 'link' | 'screen' | 'trust'
export type Focus = Scope & { stage: StageName }

const reversed = (relation: Relation) => {
	const result: Relation = new Map()

	for (const [from, targets] of relation) {
		for (const to of targets) {
			relate(result, to, from)
		}
	}

	return result
}

const filesReachedBy = (candidates: Candidate[], ledger: Ledger) =>
	candidates.length > 0 ? createReach(ledger)(candidates.map(({ key }) => key)) : new Set<string>()

const link: Stage = {
	focusOn: ({ index }) => ({ index: onlyNames(index), files: new Set(), types: new Set() }),
	record: ({ index, ledger, project, surveys }) => {
		recordMentions(project, surveys, { index, ledger })
		recordNamespaces(project, surveys, { index, ledger })
	},
}

const screen: Stage = {
	focusOn: ({ index, ledger, openCandidates, workspace }) => {
		recordNamesOutsideProjects({ index, ledger }, workspace)
		const candidates = openCandidates('names')
		const receivers = candidates.flatMap(candidate => (candidate.kind === 'parameter' ? [candidate.receiver] : []))
		const others = candidates.filter(({ kind }) => kind !== 'parameter')

		return {
			index: narrow(index, candidates, new Set(receivers)),
			files: filesReachedBy(others, ledger),
			types: new Set(),
		}
	},
	record: ({ files, index, ledger, project, surveys }) => {
		const within = surveys.filter(({ file }) => files.has(file.fileName))

		recordCalls(project, surveys, { index, ledger })
		recordSupplies(project, within, { index, ledger })
	},
}

const trust: Stage = {
	focusOn: ({ index, ledger, openCandidates }) => {
		const { mentionsByType, receiversByArrivingType } = ledger.relations
		const properties = openCandidates('supplies').filter(candidate => candidate.kind === 'property')
		const mentioning = reversed(mentionsByType)
		const types = followAll(
			properties.flatMap(({ owners }) => owners),
			type => relatedTo(mentioning, type),
		)
		const receivers = new Set([...types].flatMap(type => [...relatedTo(receiversByArrivingType, type)]))

		return { index: narrow(index, [], receivers), files: filesReachedBy(properties, ledger), types }
	},
	record: ({ files, index, ledger, project, surveys, types }) => {
		const within = inProduction(surveys).filter(({ file }) => files.has(file.fileName))

		recordCalls(project, surveys, { index, ledger })
		recordUncheckedFlows(project, within, ledger, types)
	},
}

export const STAGES: Record<StageName, Stage> = { link, screen, trust }
export const STAGES_IN_ORDER = ['link', 'screen', 'trust'] as const
