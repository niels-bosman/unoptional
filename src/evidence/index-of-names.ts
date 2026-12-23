import { isExportAssignment, isSourceFile } from 'typescript/ast'
import { addAll, listOf, relate, relatedTo, type Relation } from '../collections.ts'
import type { Definition } from '../compiler/index.ts'
import type { Candidate } from './candidates.ts'
import { mergeRelation } from './ledger.ts'
import { isTypeDeclaration } from './type-owners.ts'

export type Receiver = {
	key: string
	name: string
	file: string
	isTraceable: boolean
	isComponent: boolean
}

export type Target = { key: string; component: string; isType: boolean; isFile: boolean }
export type Link = { name: string; declares: string[]; targets: Target[] }

export type Index = {
	candidates: Map<string, Candidate>
	receivers: Map<string, Receiver>
	receiversByDeclaration: Relation
	receiverNames: Set<string>
	memberNames: Set<string>
	typeNames: Set<string>
	namespaceNames: Set<string>
	links: Link[]
}

export const componentKey = (file: string) => `component:${file}`

export const createIndex = (): Index => ({
	candidates: new Map(),
	receivers: new Map(),
	receiversByDeclaration: new Map(),
	receiverNames: new Set(),
	memberNames: new Set(),
	typeNames: new Set(),
	namespaceNames: new Set(),
	links: [],
})

export const targetOf = ({ key, node }: Definition): Target => ({
	key,
	component: isExportAssignment(node) || isSourceFile(node) ? componentKey(node.getSourceFile().fileName) : '',
	isType: isTypeDeclaration(node),
	isFile: isSourceFile(node),
})

export const receiversOf = ({ receivers, receiversByDeclaration }: Index, targets: Target[]): Receiver[] =>
	targets
		.flatMap(({ component, key }) => {
			const declared = relatedTo(receiversByDeclaration, key)

			return [...(declared.size > 0 ? declared : relatedTo(receiversByDeclaration, component))]
		})
		.flatMap(key => listOf(receivers.get(key)))

const follow = (index: Index, { declares, name, targets }: Link) => {
	for (const { key } of receiversOf(index, targets)) {
		index.receiverNames.add(name)

		for (const declaration of declares) {
			relate(index.receiversByDeclaration, declaration, key)
		}
	}

	if (targets.some(({ isType }) => isType)) {
		index.typeNames.add(name)
	}

	if (targets.some(({ isFile }) => isFile)) {
		index.namespaceNames.add(name)
	}
}

const followLinks = (index: Index) => {
	const { size } = index.receiversByDeclaration

	for (const link of index.links) {
		follow(index, link)
	}

	if (index.receiversByDeclaration.size > size) {
		followLinks(index)
	}
}

export const mergeIndexes = (parts: Index[]): Index => {
	const merged = createIndex()

	for (const part of parts) {
		for (const [key, candidate] of part.candidates) {
			merged.candidates.set(key, candidate)
		}

		for (const [key, receiver] of part.receivers) {
			merged.receivers.set(key, receiver)
		}
		mergeRelation(merged.receiversByDeclaration, part.receiversByDeclaration)
		addAll(merged.receiverNames, part.receiverNames)
		addAll(merged.memberNames, part.memberNames)
		addAll(merged.typeNames, part.typeNames)
		merged.links.push(...part.links)
	}
	followLinks(merged)

	return merged
}

export const onlyNames = ({ namespaceNames, typeNames }: Index): Index => ({
	...createIndex(),
	namespaceNames,
	typeNames,
})

export const narrow = (index: Index, candidates: Candidate[], receiverKeys: ReadonlySet<string>): Index => {
	const receivers = new Map([...index.receivers].filter(([key]) => receiverKeys.has(key)))
	const names = new Set([...receivers.values()].map(({ name }) => name))
	const links = index.links.filter(({ targets }) => receiversOf({ ...index, receivers }, targets).length > 0)

	addAll(
		names,
		links.map(({ name }) => name),
	)

	return {
		...createIndex(),
		candidates: new Map(candidates.map(candidate => [candidate.key, candidate])),
		receivers,
		receiversByDeclaration: new Map(
			[...index.receiversByDeclaration].filter(([, keys]) => [...keys].some(key => receiverKeys.has(key))),
		),
		receiverNames: new Set([...names].filter(name => index.receiverNames.has(name))),
		memberNames: new Set([...names].filter(name => index.memberNames.has(name))),
		namespaceNames: index.namespaceNames,
	}
}
