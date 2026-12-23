import {
	SyntaxKind,
	isBindingElement,
	isClassDeclaration,
	isEnumDeclaration,
	isExportAssignment,
	isExportDeclaration,
	isFunctionDeclaration,
	isImportDeclaration,
	isImportEqualsDeclaration,
	isInterfaceDeclaration,
	isModuleDeclaration,
	isStringLiteral,
	isTypeAliasDeclaration,
	isVariableDeclaration,
	isVariableStatement,
	type Node,
	type SourceFile,
} from 'typescript/ast'
import { addAll, listOf, relate, type Relation } from '../collections.ts'
import { hasModifier, nameOf, textOf, walk } from '../syntax.ts'
import { namesExposedBy } from './exposed-names.ts'
import { DEFAULT, importsIn, recordExport, type Import } from './module-links.ts'

export type Outline = {
	candidates: ReadonlyMap<Node, string>
	imports: Import[]
	dependencies: Relation
	globals: Set<string>
}

const boundNames = (name: Node): string[] => {
	const names: string[] = [textOf(name)].filter(text => text !== '')

	name.forEachChild(child => {
		if (isBindingElement(child)) {
			names.push(...listOf(child.name).flatMap(boundNames))
		}
	})

	return names
}

const isDeclaration = (node: Node) =>
	isFunctionDeclaration(node) ||
	isClassDeclaration(node) ||
	isInterfaceDeclaration(node) ||
	isTypeAliasDeclaration(node) ||
	isEnumDeclaration(node) ||
	isModuleDeclaration(node)

const declare = (names: string[], node: Node, outline: Outline) => {
	const { dependencies } = outline
	const exposed = namesExposedBy(node, outline)

	for (const name of names) {
		relate(dependencies, name, name)

		for (const other of exposed) {
			relate(dependencies, name, other)
		}
	}
}

const connect = (names: ReadonlySet<string>, hub: string, { dependencies }: Outline) => {
	for (const name of names) {
		relate(dependencies, name, hub)
		relate(dependencies, hub, name)
	}
}

const isAugmentation = (node: Node) =>
	isModuleDeclaration(node) && (isStringLiteral(node.name) || node.name.text === 'global')

const outlineStatement = (node: Node, outline: Outline) => {
	if (isImportDeclaration(node)) {
		outline.imports.push(...importsIn(node))
	} else if (isExportDeclaration(node)) {
		recordExport(node, outline)
	} else if (isExportAssignment(node)) {
		declare([DEFAULT], node.expression, outline)
	} else if (isImportEqualsDeclaration(node)) {
		declare([node.name.text], node, outline)
	} else if (isAugmentation(node)) {
		outlineGlobals(node, outline)
	} else if (isVariableStatement(node)) {
		for (const declaration of node.declarationList.declarations) {
			declare(boundNames(declaration.name), declaration, outline)
		}
	} else if (isDeclaration(node)) {
		const defaults = hasModifier(node, SyntaxKind.DefaultKeyword) ? [DEFAULT] : []

		declare(
			[nameOf(node), ...defaults].filter(name => name !== ''),
			node,
			outline,
		)
	} else {
		connect(namesExposedBy(node, outline), `statement ${node.pos}`, outline)
	}
}

const outlineGlobals = (block: Node, outline: Outline) => {
	const { globals } = outline

	const declareGlobal = (names: string[], node: Node) => {
		declare(names, node, outline)
		addAll(globals, names)
	}

	walk(block, node => {
		if (isInterfaceDeclaration(node)) {
			declareGlobal([node.name.text], node)

			for (const member of node.members) {
				declareGlobal(
					[nameOf(member)].filter(name => name !== ''),
					member,
				)
			}
		} else if (isVariableDeclaration(node)) {
			declareGlobal(boundNames(node.name), node)
		} else if (isDeclaration(node) && !isAugmentation(node)) {
			declareGlobal([nameOf(node)], node)
		}
	})
}

const isModuleStatement = (node: Node) =>
	isImportDeclaration(node) ||
	isExportDeclaration(node) ||
	isExportAssignment(node) ||
	isImportEqualsDeclaration(node) ||
	hasModifier(node, SyntaxKind.ExportKeyword)

export const outlineOf = (file: SourceFile, candidates: ReadonlyMap<Node, string>): Outline => {
	const outline: Outline = { candidates, imports: [], dependencies: new Map(), globals: new Set() }

	for (const statement of file.statements) {
		outlineStatement(statement, outline)
	}

	if (!file.statements.some(isModuleStatement)) {
		outlineGlobals(file, outline)
	}

	return outline
}
