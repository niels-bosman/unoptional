import {
	isBindingElement,
	isExportAssignment,
	isExportDeclaration,
	isExportSpecifier,
	isImportSpecifier,
	isNamespaceExport,
	isNamespaceImport,
	isPropertyAccessExpression,
	isQualifiedName,
	isSourceFile,
	isTypeQueryNode,
	type Node,
} from 'typescript/ast'
import { addAll, relate } from '../collections.ts'
import type { Definition, Project } from '../compiler/index.ts'
import { wordsIn } from '../syntax.ts'
import type { Workspace } from '../workspace.ts'
import { recordDynamicImports } from './dynamic-imports.ts'
import type { Ledger, Records } from './ledger.ts'
import { shouldResolve } from './specifiers.ts'
import { inProduction, type Name, type Survey } from './survey.ts'

const filesAmong = (definitions: Definition[]) => definitions.map(({ node }) => node).filter(isSourceFile)

const recordSpecifiers = (project: Project, surveys: Survey[], ledger: Ledger, workspace: Workspace) => {
	const specifiers = surveys.flatMap(({ file, specifiers: nodes }) => nodes.map(node => ({ node, file })))

	for (const [{ file, node }, definitions] of project.definitionsOf(specifiers, specifier => specifier.node)) {
		const targets = filesAmong(definitions)
		const isExportOfAll = isExportDeclaration(node.parent) && !node.parent.exportClause

		if (shouldResolve(node.text, workspace) && !targets.some(({ isDeclarationFile }) => !isDeclarationFile)) {
			addAll(ledger.marks.namesUsedOutside, wordsIn(file.originalText))
		}

		if (isExportOfAll) {
			for (const { fileName } of targets) {
				relate(ledger.relations.reexportsByFile, file.fileName, fileName)
			}
		}
	}
}

const allNamesIn = ({ names }: Survey) => [...names.values()].flat()

const recordReexports = (project: Project, surveys: Survey[], { relations }: Ledger) => {
	const exported = surveys
		.flatMap(allNamesIn)
		.filter(({ parent }) => isExportSpecifier(parent) || isExportAssignment(parent))

	for (const [name, definitions] of project.definitionsOf(exported, node => node)) {
		for (const { key } of definitions) {
			relate(relations.reexportsByFile, name.getSourceFile().fileName, key)
		}
	}
}

const isDeclarationOfName = ({ parent }: Node) =>
	isNamespaceImport(parent) || isNamespaceExport(parent) || isExportSpecifier(parent) || isImportSpecifier(parent)

const readsOneMember = (name: Name) => {
	const { parent } = name

	return (
		(isPropertyAccessExpression(parent) &&
			(parent.expression === name || (parent.name === name && isPropertyAccessExpression(parent.parent)))) ||
		(isQualifiedName(parent) && parent.left === name) ||
		isTypeQueryNode(parent)
	)
}

const recordNamespaces = (project: Project, surveys: Survey[], { index, ledger }: Records) => {
	const uses = surveys
		.flatMap(({ names }) => [...names].filter(([text]) => index.namespaceNames.has(text)).flatMap(([, own]) => own))
		.filter(name => !isDeclarationOfName(name) && !readsOneMember(name))

	for (const [, definitions] of project.definitionsOf(uses, name => name)) {
		addAll(
			ledger.marks.openModules,
			filesAmong(definitions).map(({ fileName }) => fileName),
		)
	}
}

const isPropertyRead = (name: Name) =>
	(isPropertyAccessExpression(name.parent) && name.parent.name === name) ||
	(isBindingElement(name.parent) && (name.parent.propertyName ?? name.parent.name) === name)

const recordPropertyReads = (surveys: Survey[], { marks }: Ledger) => {
	for (const { names } of surveys) {
		for (const [text, uses] of names) {
			if (uses.some(isPropertyRead)) {
				marks.accessedNames.add(text)
			}
		}
	}
}

export const recordModules = (project: Project, surveys: Survey[], records: Records, workspace: Workspace) => {
	const { ledger } = records
	const production = inProduction(surveys)

	recordSpecifiers(project, production, ledger, workspace)
	recordReexports(project, production, ledger)
	recordNamespaces(project, production, records)
	recordDynamicImports(project, production, ledger, workspace)
	recordPropertyReads(production, ledger)
}
