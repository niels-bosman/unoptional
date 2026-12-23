import { dirname, resolve } from 'node:path'
import { isSourceFile, type StringLiteral } from 'typescript/ast'
import type { Project } from '../compiler/index.ts'
import { isDeclarationFile } from '../file-names.ts'
import type { Workspace } from '../workspace.ts'
import { UNKNOWN_FILE, type FileOutline, type Ledger } from './ledger.ts'
import { isOnlyAName } from './exposed-names.ts'
import { EVERYTHING } from './module-links.ts'
import { outlineOf, type Outline } from './outline.ts'
import { shouldResolve } from './specifiers.ts'
import { surveyFile, type Survey } from './survey.ts'

type Outlined = { survey: Survey; outline: Outline }

const targetsOf = (project: Project, specifiers: StringLiteral[]) =>
	new Map(
		project
			.definitionsOf([...new Set(specifiers)], node => node)
			.map(([specifier, definitions]) => [
				specifier,
				definitions
					.map(({ node }) => node)
					.filter(isSourceFile)
					.map(({ fileName }) => fileName),
			]),
	)

const ENDINGS = ['', '.ts', '.tsx', '.mts', '.cts', '.vue', '.d.ts', '/index.ts', '/index.tsx']

const targetsByPath = (specifier: StringLiteral, { sources }: Workspace) => {
	const path = resolve(dirname(specifier.getSourceFile().fileName), specifier.text)
	const withoutScript = path.replace(/\.([cm]?)js(x?)$/, '.$1ts$2')

	return [...ENDINGS.map(ending => path + ending), withoutScript].filter(file => sources.has(file)).slice(0, 1)
}

const targetsOrGuess = (specifier: StringLiteral, targets: string[], workspace: Workspace) => {
	if (targets.some(file => !isDeclarationFile(file) || workspace.listed.has(file))) {
		return targets
	}

	if (!shouldResolve(specifier.text, workspace)) {
		return targets
	}
	const byPath = specifier.text.startsWith('.') ? targetsByPath(specifier, workspace) : []

	return [...targets, ...(byPath.length > 0 ? byPath : [UNKNOWN_FILE])]
}

const kebabCase = (name: string) => name.replaceAll(/\B([A-Z])/g, '-$1').toLowerCase()

const usesOf = ({ names, texts }: Survey, globals: ReadonlySet<string>) => {
	const used = [...globals].filter(name => names.has(name) || texts.has(name) || texts.has(kebabCase(name)))
	const members = used.filter(name => !names.has(name) || names.get(name)?.some(isOnlyAName))

	return { usedGlobals: used, usedMembers: members }
}

const dependentsIn = ({ candidates, dependencies, imports }: Outline, globals: ReadonlySet<string>) => {
	const known = new Set([
		...dependencies.keys(),
		...imports.map(({ local }) => local),
		...candidates.values(),
		...globals,
	])
	const dependents = new Map<string, string[]>()

	for (const [name, others] of dependencies) {
		for (const other of others) {
			if (other !== name && known.has(other)) {
				const listed = dependents.get(other) ?? []

				listed.push(name)
				dependents.set(other, listed)
			}
		}
	}

	return [...dependents]
}

const declarationsIn = (project: Project, { outlines }: Ledger): Outlined[] =>
	project
		.parse(project.declarationFiles.filter(file => !outlines.has(file)))
		.map(file => ({ outline: outlineOf(file, new Map()), survey: surveyFile(file, true) }))

export const recordOutlines = (project: Project, surveys: Survey[], ledger: Ledger, workspace: Workspace) => {
	const declarations = declarationsIn(project, ledger)
	const outlined = [
		...declarations,
		...surveys.map(survey => ({ survey, outline: outlineOf(survey.file, survey.candidateNodes) })),
	]
	const targets = targetsOf(
		project,
		outlined.flatMap(({ outline, survey }) => [...outline.imports.map(({ specifier }) => specifier), ...survey.loads]),
	)
	const globalsOf = (file: string) => ledger.outlines.get(file)?.globals ?? []
	const globals = new Set([
		...project.declarationFiles.flatMap(globalsOf),
		...outlined.flatMap(({ outline }) => [...outline.globals]),
	])

	for (const { outline, survey } of outlined) {
		const loads = survey.loads.map(specifier => ({ imported: EVERYTHING, local: '', specifier }))
		const imports: FileOutline['imports'] = [...outline.imports, ...loads].map(({ imported, local, specifier }) => ({
			imported,
			local,
			targets: targetsOrGuess(specifier, targets.get(specifier) ?? [], workspace),
		}))

		ledger.outlines.set(survey.file.fileName, {
			...usesOf(survey, globals),
			names: [...outline.dependencies.keys()],
			dependents: dependentsIn(outline, globals),
			globals: [...outline.globals],
			imports: imports.filter(({ targets: found }) => found.length > 0),
		})
	}
}
