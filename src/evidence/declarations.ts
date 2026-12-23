import { isCallExpression, SyntaxKind, type Expression, type SourceFile } from 'typescript/ast'
import { relate } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import { isHandwritten, keyOf, walk } from '../syntax.ts'
import { componentKey, createIndex, targetOf, type Index, type Link } from './index-of-names.ts'
import type { Ledger } from './ledger.ts'
import type { DeclaredReceiver } from './receivers.ts'
import type { Survey } from './survey.ts'

const recordReceiver = (index: Index, { marks }: Ledger, { isExported, isLeaked, receiver }: DeclaredReceiver) => {
	index.receivers.set(receiver.key, receiver)

	if (isExported) {
		marks.exportedReceivers.add(receiver.key)
	}

	if (isLeaked) {
		marks.leakedReceivers.add(receiver.key)
	}
}

const recordVueComponent = (index: Index, ledger: Ledger, { fileName }: SourceFile) => {
	const key = componentKey(fileName)
	const name = fileName.slice(fileName.lastIndexOf('/') + 1, -'.vue'.length)

	recordReceiver(index, ledger, {
		receiver: { key, name, file: fileName, isTraceable: false, isComponent: true },
		declarations: [key],
		isExported: true,
		isLeaked: false,
		isMember: false,
	})
	relate(index.receiversByDeclaration, key, key)
}

const recordSurvey = (index: Index, ledger: Ledger, survey: Survey) => {
	const { callbacks, candidates, file, receivers, typeNames } = survey

	for (const candidate of candidates) {
		index.candidates.set(candidate.key, candidate)
	}

	for (const declared of receivers) {
		recordReceiver(index, ledger, declared)
		index.receiverNames.add(declared.receiver.name)

		if (declared.isMember) {
			index.memberNames.add(declared.receiver.name)
		}

		for (const declaration of declared.declarations) {
			relate(index.receiversByDeclaration, declaration, declared.receiver.key)
		}
	}

	for (const { declared } of callbacks.filter(({ node }) => isHandwritten(node, file))) {
		recordReceiver(index, ledger, declared)
	}

	for (const name of typeNames) {
		index.typeNames.add(name)
	}

	if (file.fileName.endsWith('.vue')) {
		recordVueComponent(index, ledger, file)
	}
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

const wrapperLinks = (project: Project, surveys: Survey[]): Link[] => {
	const wrappers = surveys.flatMap(survey => survey.wrappers)

	return project
		.definitionsOf(wrappers, ({ wrapped }) => importedIn(wrapped))
		.map(([{ variable }, definitions]) => ({
			name: variable.name.getText(),
			declares: [keyOf(variable)],
			targets: definitions.map(targetOf),
		}))
}

const renameLinks = (project: Project, surveys: Survey[]): Link[] => {
	const renames = surveys.flatMap(survey => survey.renames)

	return project
		.definitionsOf(renames, name => name)
		.map(([{ text }, definitions]) => ({ name: text, declares: [], targets: definitions.map(targetOf) }))
		.filter(({ targets }) => targets.length > 0)
}

export const indexDeclarations = (project: Project, surveys: Survey[], ledger: Ledger): Index => {
	const index = createIndex()

	for (const survey of surveys) {
		recordSurvey(index, ledger, survey)
	}

	return { ...index, links: [...wrapperLinks(project, surveys), ...renameLinks(project, surveys)] }
}
