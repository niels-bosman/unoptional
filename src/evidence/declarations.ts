import {
	isCallExpression,
	isExportAssignment,
	isSourceFile,
	SyntaxKind,
	type Expression,
	type Node,
	type SourceFile,
} from 'typescript/ast'
import { listOf, relate, relatedTo } from '../collections.ts'
import type { Definition, Project } from '../compiler/index.ts'
import { keyOf, walk } from '../syntax.ts'
import type { Ledger, Receiver } from './ledger.ts'
import type { DeclaredReceiver } from './receivers.ts'
import type { Survey } from './survey.ts'
import { isTypeDeclaration } from './type-owners.ts'

export const vueComponentKey = ({ fileName }: SourceFile) => `component:${fileName}`

export const isVueComponent = ({ key }: Receiver) => key.startsWith('component:')

export const receiversAmong = ({ receivers, relations }: Ledger, definitions: Definition[]): Receiver[] =>
	definitions
		.flatMap(({ key, node }) => {
			const declared = relatedTo(relations.receiversByDeclaration, key)
			const isWholeFile = isExportAssignment(node) || isSourceFile(node)

			return declared.size === 0 && isWholeFile
				? [...relatedTo(relations.receiversByDeclaration, vueComponentKey(node.getSourceFile()))]
				: [...declared]
		})
		.flatMap(key => listOf(receivers.get(key)))

export const recordReceiver = (ledger: Ledger, { isExported, isLeaked, receiver }: DeclaredReceiver) => {
	const { exportedReceivers, leakedReceivers } = ledger.marks

	ledger.receivers.set(receiver.key, receiver)

	if (isExported) {
		exportedReceivers.add(receiver.key)
	}

	if (isLeaked) {
		leakedReceivers.add(receiver.key)
	}
}

const recordVueComponent = (ledger: Ledger, file: SourceFile) => {
	const { fileName } = file
	const key = vueComponentKey(file)
	const name = fileName.slice(fileName.lastIndexOf('/') + 1, -'.vue'.length)

	recordReceiver(ledger, {
		receiver: { key, name, file: fileName, isTraceable: false, isComponent: true },
		declarations: [key],
		isExported: true,
		isLeaked: false,
	})
	relate(ledger.relations.receiversByDeclaration, key, key)
}

const importedIn = (loader: Expression): Expression => {
	const specifiers: Expression[] = []

	walk(loader, node => {
		if (isCallExpression(node) && node.expression.kind === SyntaxKind.ImportKeyword) {
			specifiers.push(...node.arguments.slice(0, 1))
		}
	})

	return specifiers[0] ?? loader
}

const recordSurvey = (ledger: Ledger, { candidates, file, receivers, typeNames }: Survey) => {
	for (const candidate of candidates) {
		ledger.candidates.set(candidate.key, candidate)
	}

	for (const declared of receivers) {
		recordReceiver(ledger, declared)
		ledger.marks.receiverNames.add(declared.receiver.name)

		for (const declaration of declared.declarations) {
			relate(ledger.relations.receiversByDeclaration, declaration, declared.receiver.key)
		}
	}

	for (const name of typeNames) {
		ledger.marks.typeNames.add(name)
	}

	if (file.fileName.endsWith('.vue')) {
		recordVueComponent(ledger, file)
	}
}

const recordWrappers = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const wrappers = surveys.flatMap(survey => survey.wrappers)

	for (const [{ variable }, definitions] of project.definitionsOf(wrappers, ({ wrapped }) => importedIn(wrapped))) {
		for (const { key } of receiversAmong(ledger, definitions)) {
			relate(ledger.relations.receiversByDeclaration, keyOf(variable), key)
			ledger.marks.receiverNames.add(variable.name.getText())
		}
	}
}

const refersTo = (definitions: Definition[], matches: (node: Node) => boolean) =>
	definitions.some(({ node }) => matches(node))

const recordRenames = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const { namespaceNames, receiverNames, typeNames } = ledger.marks
	const renames = surveys.flatMap(survey => survey.renames)

	for (const [{ text }, definitions] of project.definitionsOf(renames, name => name)) {
		if (receiversAmong(ledger, definitions).length > 0) {
			receiverNames.add(text)
		}

		if (refersTo(definitions, isTypeDeclaration)) {
			typeNames.add(text)
		}

		if (refersTo(definitions, isSourceFile)) {
			namespaceNames.add(text)
		}
	}
}

export const recordDeclarations = (project: Project, surveys: Survey[], ledger: Ledger) => {
	for (const survey of surveys) {
		recordSurvey(ledger, survey)
	}
	recordWrappers(project, surveys, ledger)
	recordRenames(project, surveys, ledger)
}
