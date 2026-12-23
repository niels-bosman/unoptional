import {
	isAwaitExpression,
	isBindingElement,
	isCallExpression,
	isExportDeclaration,
	isExportSpecifier,
	isNamespaceExport,
	isNamespaceImport,
	isPropertyAccessExpression,
	isQualifiedName,
	isSourceFile,
	isStringLiteral,
	isTemplateExpression,
	isTypeQueryNode,
	SyntaxKind,
	type CallExpression,
	type Node,
} from 'typescript/ast'
import { matchesGlob } from 'node:path'
import type { Project } from '../compiler.ts'
import { ancestors, calleeName, walk, wordsIn } from '../syntax.ts'
import type { Survey } from '../survey.ts'
import type { Workspace } from '../workspace.ts'
import { relate, type Ledger } from './ledger.ts'

const isAsset = (specifier: string) =>
	/\.(?!(?:[cm]?[jt]sx?|vue|svelte|astro)$)[a-z\d]+(?:\?.*)?$/i.test(specifier) || specifier.includes('?')

const isWorkspaceImport = (specifier: string, { packageNames }: Workspace) =>
	/^(?:[@~#$]?\/|\.|#)/.test(specifier) ||
	[...packageNames].some(name => specifier === name || specifier.startsWith(`${name}/`))

/** `save` in `api.save` and in `const { save } = api`. */
const isAccess = (name: Node) =>
	(isPropertyAccessExpression(name.parent) && name.parent.name === name) ||
	(isBindingElement(name.parent) && (name.parent.propertyName ?? name.parent.name) === name)

/** Records modules that code reaches as a whole, and imports that lead to code nobody can check. */
export const recordModules = (project: Project, surveys: Survey[], ledger: Ledger, workspace: Workspace) => {
	const production = surveys.filter(survey => !survey.isTest)

	recordSpecifiers(project, production, ledger, workspace)
	recordNamespaces(project, production, ledger)
	recordDynamicImports(project, production, ledger, workspace)

	for (const { names } of production) {
		for (const [text, uses] of names) {
			if (uses.some(isAccess)) {
				ledger.accessedNames.add(text)
			}
		}
	}
}

const recordSpecifiers = (project: Project, surveys: Survey[], ledger: Ledger, workspace: Workspace) => {
	const specifiers = surveys.flatMap(survey => survey.specifiers.map(node => ({ node, survey })))
	project.definitionsOf(specifiers.map(({ node }) => node)).forEach((definitions, index) => {
		const { node, survey } = specifiers[index]!
		const target = definitions.find(definition => isSourceFile(definition.node))?.node.getSourceFile()
		const { parent } = node

		if (isWorkspaceImport(node.text, workspace) && !isAsset(node.text) && (!target || target.isDeclarationFile)) {
			// The import points at a missing file or at build output, so its uses do not count anywhere.
			for (const word of wordsIn(survey.file.originalText)) {
				ledger.outsideNames.add(word)
			}
		}

		if (target && isExportDeclaration(parent) && !parent.exportClause) {
			relate(ledger.reexports, survey.file.fileName, target.fileName)
		}
	})
	const exported = surveys.flatMap(survey =>
		[...survey.names.values()]
			.flat()
			.filter(({ parent }) => isExportSpecifier(parent) || parent.kind === SyntaxKind.ExportAssignment),
	)

	project.definitionsOf(exported).forEach((definitions, index) => {
		for (const { key } of definitions) {
			relate(ledger.reexports, exported[index]!.getSourceFile().fileName, key)
		}
	})
}

/** `import * as shop` is fine while the code writes `shop.open()`. Any other use exposes every export. */
const recordNamespaces = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const uses = surveys
		.flatMap(survey => [...survey.names].flatMap(([text, names]) => (ledger.namespaceNames.has(text) ? names : [])))
		.filter(
			({ parent }) =>
				!isNamespaceImport(parent) &&
				!isNamespaceExport(parent) &&
				!isExportSpecifier(parent) &&
				parent.kind !== SyntaxKind.ImportSpecifier,
		)

	project.definitionsOf(uses).forEach((definitions, index) => {
		const name = uses[index]!
		const { parent } = name
		const isMember =
			(isPropertyAccessExpression(parent) && parent.expression === name) ||
			(isPropertyAccessExpression(parent.parent) && isPropertyAccessExpression(parent) && parent.name === name) ||
			(isQualifiedName(parent) && parent.left === name) ||
			isTypeQueryNode(parent)

		if (!isMember) {
			for (const { node } of definitions.filter(definition => isSourceFile(definition.node))) {
				ledger.openModules.add(node.getSourceFile().fileName)
			}
		}
	})
}

/** `const Panel = defineAsyncComponent(() => import('./Panel.vue'))` keeps every use of the module visible. */
const isWrappedImport = (call: CallExpression, survey: Survey) => {
	const wrapped = new Set(survey.wrappers.map(wrapper => wrapper.wrapped))

	return (
		!isAwaitExpression(call.parent) &&
		[...ancestors(call)].some(parent => wrapped.has(parent)) &&
		[...ancestors(call)].some(
			parent => isCallExpression(parent) && calleeName(parent.expression) === 'defineAsyncComponent',
		)
	)
}

const recordDynamicImports = (project: Project, surveys: Survey[], ledger: Ledger, workspace: Workspace) => {
	const calls = surveys.flatMap(survey =>
		survey.dynamicImports.filter(call => !isWrappedImport(call, survey)).map(call => ({ call, survey })),
	)
	const literals = calls.flatMap(({ call, survey }) => {
		const found: Array<{ node: Node; path: string }> = []

		walk(call, node => {
			if (isStringLiteral(node)) {
				found.push({ node, path: node.text })
			} else if (isTemplateExpression(node)) {
				// shortcut: import(`./${name}`) counts as a glob, but import(name) is not followed. Upgrade if that hides callers.
				found.push({
					node,
					path: node
						.getText()
						.slice(1, -1)
						.replaceAll(/\$\{[^}]*\}/g, '*'),
				})
			}
		})

		return found.map(({ node, path }) => ({
			node,
			path,
			survey,
			isGlob: path.includes('*') || call.expression.kind !== SyntaxKind.ImportKeyword,
		}))
	})

	project.definitionsOf(literals.map(({ node }) => node)).forEach((definitions, index) => {
		const { isGlob, path, survey } = literals[index]!
		const target = definitions.find(definition => isSourceFile(definition.node))?.node.getSourceFile().fileName

		if (target !== undefined) {
			ledger.openModules.add(target)
		} else if (isGlob) {
			const pattern = `**/${path.replace(/^(?:[@~]?\/|\.{1,2}\/)+/, '')}`

			for (const file of workspace.sources) {
				if ([pattern, `${pattern}.*`, `${pattern}/**`].some(option => matchesGlob(file, option))) {
					ledger.openModules.add(file)
				}
			}
		} else if (isWorkspaceImport(path, workspace) && !isAsset(path)) {
			for (const word of wordsIn(survey.file.originalText)) {
				ledger.outsideNames.add(word)
			}
		}
	})
}
