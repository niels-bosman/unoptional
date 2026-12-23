import { addAll, relatedTo } from '../collections.ts'
import { fileOfKey, wordsIn } from '../syntax.ts'
import type { Workspace } from '../workspace.ts'
import type { Candidate, ParameterCandidate } from './candidates.ts'
import type { Receiver } from './index-of-names.ts'
import { mergeLedgers, type Evidence, type Records } from './ledger.ts'

export type Judgement = {
	candidate: Candidate
	callers: number
	isOnlyMarkup: boolean
	reasonsToKeep: string[]
}

type Settings = { schemas: boolean }
type Case = Records & { workspace: Workspace }

const IGNORE = 'unoptional-ignore'

const recordNamesOutsideProjects = ({ ledger, workspace: { isTest, read, sources } }: Case) => {
	const { loadedFiles, namesUsedOutside } = ledger.marks

	for (const file of sources) {
		if (!loadedFiles.has(file) && !isTest(file)) {
			addAll(namesUsedOutside, wordsIn(read(file)))
		}
	}
}

const followAll = (starts: Iterable<string>, next: (from: string) => Iterable<string>) => {
	const reached = new Set(starts)

	for (const from of reached) {
		addAll(reached, next(from))
	}

	return reached
}

const createReach = ({ index, ledger, workspace }: Case) => {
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
		relatedTo(relations.usesByReceiver, key).size === 0 &&
		(isTraceable || isComponent || !marks.accessedNames.has(name))

	const canReceiveUnseen = (key: string) => {
		const receiver = receivers.get(key)

		return !receiver || marks.leakedReceivers.has(key) || isReachable(receiver) || isUnused(receiver)
	}

	return { isReachable, canReceiveUnseen }
}

type Reach = ReturnType<typeof createReach>

const distrustedTypes = ({ ledger, workspace }: Case, { canReceiveUnseen }: Reach) => {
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
	{ index, ledger }: Case,
	{ isReachable }: Reach,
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

const createReasons = (inquiry: Case, settings: Settings) => {
	const { ledger, workspace } = inquiry
	const reach = createReach(inquiry)
	const distrusted = distrustedTypes(inquiry, reach)

	const reasonsByKind = (candidate: Candidate) => {
		switch (candidate.kind) {
			case 'parameter':
				return reasonsForParameter(inquiry, reach, candidate)
			case 'property':
				return candidate.owners.some(owner => distrusted.has(owner))
					? ['its type can hold values that TypeScript did not check']
					: []
			case 'schema':
				return [
					...(settings.schemas ? [] : ['schemas need --schemas']),
					...(workspace.isPublished(candidate.file) ? ['its package is published'] : []),
				]
		}
	}

	return (candidate: Candidate) => {
		const { file, key } = candidate
		const certain = [
			...(relatedTo(ledger.relations.suppliersByCandidate, key).size === 0 ? ['no production code passes it'] : []),
			...(ledger.marks.omittedCandidates.has(key) ? ['some code leaves it out or may pass undefined'] : []),
			...(workspace.sources.has(file) ? [] : ['git ignores its file']),
			...reasonsByKind(candidate),
		]

		return certain.length === 0 && isIgnored(candidate, workspace) ? [`a comment says ${IGNORE}`] : certain
	}
}

const byPlace = (a: Candidate, b: Candidate) => {
	if (a.file === b.file) {
		return a.start - b.start
	}

	return a.file < b.file ? -1 : 1
}

export const judge = ({ index, ledgers }: Evidence, workspace: Workspace, settings: Settings): Judgement[] => {
	const ledger = mergeLedgers(ledgers)
	const { markupSuppliersByCandidate, suppliersByCandidate } = ledger.relations

	recordNamesOutsideProjects({ index, ledger, workspace })
	const reasonsToKeep = createReasons({ index, ledger, workspace }, settings)

	return [...index.candidates.values()].toSorted(byPlace).map(candidate => {
		const callers = relatedTo(suppliersByCandidate, candidate.key).size

		return {
			candidate,
			callers,
			isOnlyMarkup: relatedTo(markupSuppliersByCandidate, candidate.key).size === callers,
			reasonsToKeep: reasonsToKeep(candidate),
		}
	})
}
