import {
	isCallExpression,
	isExportAssignment,
	isInterfaceDeclaration,
	isSourceFile,
	isTypeAliasDeclaration,
	SyntaxKind,
	type Node,
} from 'typescript/ast'
import type { Definition, Project } from '../compiler.ts'
import type { Survey } from '../survey.ts'
import { keyOf } from '../syntax.ts'
import { relate, type Ledger, type Receiver } from './ledger.ts'

export const isTypeDeclaration = (node: Node) => isInterfaceDeclaration(node) || isTypeAliasDeclaration(node)

/** The receivers behind a name. A Vue file is itself the receiver of its props. */
export const receiversAmong = ({ declared, receivers }: Ledger, definitions: Definition[]): Receiver[] =>
	definitions.flatMap(({ key, node }) => {
		const keys =
			declared.get(key) ??
			(isExportAssignment(node) || isSourceFile(node) ? declared.get(componentKey(node)) : undefined)

		return [...(keys ?? [])].flatMap(receiver => receivers.get(receiver) ?? [])
	})

/** Adds a receiver, or returns the one that is known already. */
export const addReceiver = ({ receivers }: Ledger, receiver: Receiver): Receiver => {
	const known = receivers.get(receiver.key) ?? receiver

	receivers.set(receiver.key, known)

	return known
}

const componentKey = (node: Node) => `component:${node.getSourceFile().fileName}`

const vueComponent = (fileName: string): Receiver => ({
	key: `component:${fileName}`,
	name: fileName.slice(fileName.lastIndexOf('/') + 1, -'.vue'.length),
	file: fileName,
	isTraceable: false,
	isComponent: true,
	isExported: true,
	uses: new Set(),
	isPassedAround: false,
	isLeaked: false,
})

/** `'./Base.vue'` in `() => import('./Base.vue')`. */
const specifierIn = (loader: Node): Node | undefined => {
	let found: Node | undefined

	const visit = (node: Node) => {
		if (isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword) {
			found ??= node.arguments[0]
		}
		node.forEachChild(visit)
	}

	visit(loader)

	return found
}

/** Records what the files declare, and every name under which other code can use it. */
export const recordDeclarations = (project: Project, surveys: Survey[], ledger: Ledger) => {
	for (const { candidates, file, receivers, typeNames } of surveys) {
		for (const candidate of candidates) {
			ledger.candidates.set(candidate.key, candidate)
		}

		for (const { declaration, ...receiver } of receivers) {
			addReceiver(ledger, receiver)
			relate(ledger.declared, declaration, receiver.key)

			if (receiver.name !== undefined) {
				ledger.names.add(receiver.name)
			}
		}

		for (const name of typeNames) {
			ledger.typeNames.add(name)
		}

		if (file.fileName.endsWith('.vue')) {
			const { key } = addReceiver(ledger, vueComponent(file.fileName))

			relate(ledger.declared, key, key)
		}
	}
	const wrappers = surveys.flatMap(survey => survey.wrappers)
	const wrapped = project.definitionsOf(wrappers.map(wrapper => specifierIn(wrapper.wrapped) ?? wrapper.wrapped))

	wrappers.forEach(({ variable }, index) => {
		for (const { key } of receiversAmong(ledger, wrapped[index]!)) {
			relate(ledger.declared, keyOf(variable), key)
			ledger.names.add(variable.name.getText())
		}
	})
	const renames = surveys.flatMap(survey => [...survey.renames, ...survey.namespaces])

	project.definitionsOf(renames).forEach((definitions, index) => {
		const { text } = renames[index]!

		if (receiversAmong(ledger, definitions).length > 0) {
			ledger.names.add(text)
		}

		if (definitions.some(({ node }) => isTypeDeclaration(node))) {
			ledger.typeNames.add(text)
		}

		if (definitions.some(({ node }) => isSourceFile(node))) {
			ledger.namespaceNames.add(text)
		}
	})
}
