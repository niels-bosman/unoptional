import {
	isImportSpecifier,
	isNamespaceExport,
	isNamespaceImport,
	isStringLiteral,
	type ExportDeclaration,
	type ImportDeclaration,
	type StringLiteral,
} from 'typescript/ast'
import { listOf, relate, type Relation } from '../collections.ts'
import { textOf } from '../syntax.ts'

export const EVERYTHING = '*'
export const DEFAULT = 'default'

export type Import = { local: string; imported: string; specifier: StringLiteral }

const nameOfExport = (exported: string, from: string) => `export ${exported} from ${from}`

export const isExportOfAll = (local: string) => local.startsWith(nameOfExport(EVERYTHING, ''))

type Links = { dependencies: Relation; imports: Import[] }

export const importsIn = ({ importClause, moduleSpecifier }: ImportDeclaration): Import[] => {
	if (!importClause || !isStringLiteral(moduleSpecifier)) {
		return []
	}
	const { name, namedBindings } = importClause
	const specifier = moduleSpecifier
	const named = listOf(namedBindings).flatMap((bindings): Import[] =>
		isNamespaceImport(bindings)
			? [{ local: bindings.name.text, imported: EVERYTHING, specifier }]
			: bindings.elements.filter(isImportSpecifier).map(element => ({
					local: element.name.text,
					imported: textOf(element.propertyName ?? element.name),
					specifier,
				})),
	)

	return [...listOf(name).map(({ text }) => ({ local: text, imported: DEFAULT, specifier })), ...named]
}

export const recordExport = (node: ExportDeclaration, { dependencies, imports }: Links) => {
	const { exportClause, moduleSpecifier } = node
	const from = [moduleSpecifier].flatMap(listOf).filter(isStringLiteral)

	const link = (exported: string, imported: string) => {
		for (const specifier of from) {
			const local = nameOfExport(exported, specifier.text)

			imports.push({ local, imported, specifier })
			relate(dependencies, exported, local)
		}

		if (from.length === 0) {
			relate(dependencies, exported, imported)
		}
	}

	if (!exportClause) {
		link(EVERYTHING, EVERYTHING)
	} else if (isNamespaceExport(exportClause)) {
		link(textOf(exportClause.name), EVERYTHING)
	} else {
		for (const { name, propertyName } of exportClause.elements) {
			if (textOf(name) !== textOf(propertyName ?? name) || from.length > 0) {
				link(textOf(name), textOf(propertyName ?? name))
			}
		}
	}
}
