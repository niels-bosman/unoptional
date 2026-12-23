import { addAll, followAll, relatedTo } from '../collections.ts'
import { fileOfKey, wordsIn } from '../syntax.ts'
import type { Workspace } from '../workspace.ts'
import type { Candidate, ParameterCandidate } from './candidates.ts'
import type { Receiver } from './index-of-names.ts'
import type { Records } from './ledger.ts'

export type Judgement = {
	candidate: Candidate
	callers: number
	isOnlyMarkup: boolean
	reasonsToKeep: string[]
}

export type Known = 'names' | 'supplies' | 'everything'
export type Inquiry = Records & { workspace: Workspace; schemas: boolean; known: Known }

const IGNORE = 'unoptional-ignore'

export const recordNamesOutsideProjects = ({ ledger }: Records, { isTest, read, sources }: Workspace) => {
	const { loadedFiles, namesUsedOutside } = ledger.marks

	for (const file of sources) {
		if (!loadedFiles.has(file) && !isTest(file)) {
			addAll(namesUsedOutside, wordsIn(read(file)))
		}
	}
}

const createExposure = ({ index, known, ledger, workspace }: Inquiry) => {
	const { marks, relations } = ledger
	const { receivers, receiversByDeclaration } = index
	const exposed = followAll(marks.openModules, file => relatedTo(relations.reexportsByFile, file))
	const exposedReceivers = new Set(
		[...receiversByDeclaration]
			.filter(([declaration]) => exposed.has(declaration))
			.flatMap(([, declared]) => [...declared]),
	)

	const isReachable = ({ file, key, name }: Receiver) =>
		marks.namesUsedOutside.has(name) ||
		exposedReceivers.has(key) ||
		(marks.exportedReceivers.has(key) && (workspace.isPublished(file) || exposed.has(file)))

	const isUnused = ({ isComponent, isTraceable, key, name }: Receiver) =>
		known === 'everything' &&
		relatedTo(relations.usesByReceiver, key).size === 0 &&
		(isTraceable || isComponent || !marks.accessedNames.has(name))

	const canReceiveUnseen = (key: string) => {
		const receiver = receivers.get(key)

		return !receiver || marks.leakedReceivers.has(key) || isReachable(receiver) || isUnused(receiver)
	}

	return { isReachable, canReceiveUnseen }
}

type Exposure = ReturnType<typeof createExposure>

const distrustedTypes = ({ ledger, workspace }: Inquiry, { canReceiveUnseen }: Exposure) => {
	const { marks, relations } = ledger
	const usedOutside = [...relations.namesByExportedType]
		.filter(
			([type, names]) =>
				[...names].some(name => marks.namesUsedOutside.has(name)) || workspace.isPublished(fileOfKey(type)),
		)
		.map(([type]) => type)
	const arrivingUnseen = [...relations.receiversByArrivingType]
		.filter(([, receivers]) => [...receivers].some(canReceiveUnseen))
		.map(([type]) => type)

	return followAll([...marks.distrustedTypes, ...usedOutside, ...arrivingUnseen], type =>
		relatedTo(relations.mentionsByType, type),
	)
}

const reasonsForParameter = (
	{ index, ledger }: Inquiry,
	{ isReachable }: Exposure,
	{ receiver: key }: ParameterCandidate,
) => {
	const receiver = index.receivers.get(key)

	if (!receiver) {
		return ['its function is unknown']
	}

	return [
		...(receiver.isTraceable ? [] : ['its function can be called in ways that names do not show']),
		...(ledger.marks.passedAroundReceivers.has(key) ? ['its function is passed around as a value'] : []),
		...(isReachable(receiver) ? ['its function can be called by code that is not checked'] : []),
	]
}

const isIgnored = ({ file, start }: Candidate, { read }: Workspace) => {
	const text = read(file)
	const linesBefore = text.slice(0, start).split('\n').slice(-2)
	const [restOfLine = ''] = text.slice(start).split('\n')

	return `${linesBefore.join('\n')}${restOfLine}`.includes(IGNORE)
}

const createReasons = (inquiry: Inquiry) => {
	const { known, ledger, schemas, workspace } = inquiry
	const exposure = createExposure(inquiry)
	const distrusted = distrustedTypes(inquiry, exposure)

	const reasonsByKind = (candidate: Candidate) => {
		switch (candidate.kind) {
			case 'parameter':
				return reasonsForParameter(inquiry, exposure, candidate)
			case 'property':
				return candidate.owners.some(owner => distrusted.has(owner))
					? ['its type can hold values that TypeScript did not check']
					: []
			case 'schema':
				return [
					...(schemas ? [] : ['schemas need --schemas']),
					...(workspace.isPublished(candidate.file) ? ['its package is published'] : []),
				]
		}
	}

	return (candidate: Candidate) => {
		const { file, key } = candidate
		const certain = [
			...(known !== 'names' && relatedTo(ledger.relations.suppliersByCandidate, key).size === 0
				? ['no production code passes it']
				: []),
			...(ledger.marks.omittedCandidates.has(key) ? ['some code leaves it out or may pass undefined'] : []),
			...(workspace.sources.has(file) ? [] : ['git ignores its file']),
			...reasonsByKind(candidate),
		]

		return known === 'everything' && certain.length === 0 && isIgnored(candidate, workspace)
			? [`a comment says ${IGNORE}`]
			: certain
	}
}

export const judge = (candidates: Candidate[], inquiry: Inquiry): Judgement[] => {
	const { markupSuppliersByCandidate, suppliersByCandidate } = inquiry.ledger.relations
	const reasonsToKeep = createReasons(inquiry)

	return candidates.map(candidate => {
		const callers = relatedTo(suppliersByCandidate, candidate.key).size

		return {
			candidate,
			callers,
			isOnlyMarkup: relatedTo(markupSuppliersByCandidate, candidate.key).size === callers,
			reasonsToKeep: reasonsToKeep(candidate),
		}
	})
}
