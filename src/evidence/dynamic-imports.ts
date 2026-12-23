import { matchesGlob } from 'node:path'
import {
	isAwaitExpression,
	isCallExpression,
	isSourceFile,
	isStringLiteral,
	isTemplateExpression,
	SyntaxKind,
	type CallExpression,
	type Node,
	type SourceFile,
} from 'typescript/ast'
import { addAll, memoize } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import { ancestorsOf, calleeName, walk, wordsIn } from '../syntax.ts'
import type { Workspace } from '../workspace.ts'
import type { Ledger } from './ledger.ts'
import { shouldResolve } from './specifiers.ts'
import type { Survey } from './survey.ts'

type Loaded = { node: Node; path: string; file: SourceFile; isGlob: boolean }

const isAsyncComponentImport = (call: CallExpression, { wrappers }: Survey) => {
	const wrapped = new Set<Node>(wrappers.map(wrapper => wrapper.wrapped))
	const ancestors = ancestorsOf(call)

	return (
		!isAwaitExpression(call.parent) &&
		ancestors.some(parent => wrapped.has(parent)) &&
		ancestors.some(parent => isCallExpression(parent) && calleeName(parent.expression) === 'defineAsyncComponent')
	)
}

const pathsIn = (call: CallExpression) => {
	const paths: Array<{ node: Node; path: string }> = []

	walk(call, node => {
		if (isStringLiteral(node)) {
			paths.push({ node, path: node.text })
		} else if (isTemplateExpression(node)) {
			const template = node.getText().slice(1, -1)

			paths.push({ node, path: template.replaceAll(/\$\{[^}]*\}/g, '*') })
		}
	})

	return paths
}

const loadedIn = (survey: Survey): Loaded[] =>
	survey.dynamicImports
		.filter(call => !isAsyncComponentImport(call, survey))
		.flatMap(call =>
			pathsIn(call).map(({ node, path }) => ({
				node,
				path,
				file: survey.file,
				isGlob: path.includes('*') || call.expression.kind !== SyntaxKind.ImportKeyword,
			})),
		)

const withoutHiddenFolders = (path: string) => path.replaceAll('/.', '/_.')

const matchingFiles = (path: string, { sources }: Workspace) => {
	const relativePath = path.replace(/^(?:[@~]?\/|\.{1,2}\/)+/, '')
	const [folders = ''] = /^(?:[\w-]+\/)*/.exec(relativePath) ?? []
	const patterns = ['', '.*', '/**'].map(ending => withoutHiddenFolders(`**/${relativePath}${ending}`))

	return [...sources].filter(
		file => file.includes(`/${folders}`) && patterns.some(pattern => matchesGlob(withoutHiddenFolders(file), pattern)),
	)
}

export const recordDynamicImports = (project: Project, surveys: Survey[], { marks }: Ledger, workspace: Workspace) => {
	const loaded = surveys.flatMap(loadedIn)
	const filesAt = memoize(
		(path: string) => path,
		path => matchingFiles(path, workspace),
	)

	for (const [{ file, isGlob, path }, definitions] of project.definitionsOf(loaded, ({ node }) => node)) {
		const targets = definitions.map(({ node }) => node).filter(isSourceFile)

		if (targets.length > 0) {
			addAll(
				marks.openModules,
				targets.map(({ fileName }) => fileName),
			)
		} else if (isGlob) {
			addAll(marks.openModules, filesAt(path))
		} else if (shouldResolve(path, workspace)) {
			addAll(marks.namesUsedOutside, wordsIn(file.originalText))
		}
	}
}
