import { createRequire } from 'node:module'
import { basename, dirname, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isShorthandPropertyAssignment, SyntaxKind, type Expression, type Node, type SourceFile } from 'typescript/ast'
import {
	SymbolFlags,
	type API,
	type Checker,
	type Diagnostic,
	type Program,
	type Signature,
	type Symbol,
	type Type,
} from 'typescript/sync'
import { UsageError } from './errors.ts'
import { keyOf } from './syntax.ts'
import { createTypes, type Types } from './types.ts'

/** Which implementation of the TypeScript 7 API to run. Both answer the same questions. */
export type CompilerName = 'typescript' | 'tsrs'

/** A declaration that a name can refer to. `key` is undefined for code outside the workspace. */
export type Definition = { key: string; node: Node }

/** Replaces `[start, end)` of a file, as the author wrote it, with spaces. */
export type Edit = { file: string; start: number; end: number }

export type Project = ReturnType<typeof openProject>
export type Compiler = Awaited<ReturnType<typeof openCompiler>>
type Request<Answer> = Generator<any, Answer, any>
type Session = { api: API; root: string; read: (file: string) => string; runExternalCode: boolean }

const BATCH = 10_000

// Read every project in strict mode. An optional value can then never look like a present one, and
// `list[0]` counts as possibly undefined even when the project itself is configured loosely.
const strictness = {
	strict: true,
	noUncheckedIndexedAccess: true,
	noEmit: true,
	composite: false,
	incremental: false,
	declaration: false,
	skipLibCheck: true,
}

const load = async (name: CompilerName, root: string): Promise<typeof import('typescript/sync')> => {
	if (name === 'typescript') {
		return import('typescript/sync')
	}
	const origins = [join(root, 'package.json'), import.meta.url].map(origin => createRequire(origin))
	let isInstalled = false

	for (const { resolve } of origins) {
		let entry: string
		let kinds: string

		try {
			entry = resolve('tsrs/sync')
			kinds = resolve('tsrs/ast')
		} catch {
			continue
		}
		const ast: { SyntaxKind: typeof SyntaxKind } = await import(pathToFileURL(kinds).href)

		// This code reads syntax trees with the numbers of the TypeScript version it was built with.
		if (ast.SyntaxKind.EndOfFile === SyntaxKind.EndOfFile && ast.SyntaxKind.SourceFile === SyntaxKind.SourceFile) {
			return import(pathToFileURL(entry).href)
		}
		isInstalled = true
	}

	throw new UsageError(
		isInstalled
			? 'This version of tsrs does not match TypeScript 7.1. Install a matching version.'
			: 'tsrs is not installed. Add it to your project, or leave out --compiler.',
	)
}

export const openCompiler = async (name: CompilerName, { root, read, runExternalCode }: Omit<Session, 'api'>) => {
	const { API } = await load(name, root)
	const api = new API({ cwd: root, runExternalCode })
	const session = { api, root, read, runExternalCode }

	return {
		/** The given configs, and those that solution-style configs refer to, each with the files it lists. */
		expand: (configs: string[]) => {
			const seen = new Set<string>()

			const visit = (config: string): Array<{ config: string; files: string[] }> => {
				if (seen.has(config)) {
					return []
				}
				seen.add(config)
				const { fileNames, projectReferences = [] } = api.parseConfigFile(config)
				const references = projectReferences.map(({ path }) =>
					path.endsWith('.json') ? path : join(path, 'tsconfig.json'),
				)

				return [...references.flatMap(visit), ...(fileNames.length > 0 ? [{ config, files: [...fileNames] }] : [])]
			}

			return configs.flatMap(visit)
		},
		open: (config: string, edits: Edit[] = []) => openProject(session, config, edits),
		close: () => {
			api.close()
		},
	}
}

/** Sends one request per item, many at a time: a large project has more items than a call can have arguments. */
const askAll = <Item, Answer>(api: API, items: readonly Item[], request: (item: Item) => Request<Answer>): Answer[] => {
	const answers: Answer[] = []

	for (let at = 0; at < items.length; at += BATCH) {
		for (const answer of api.batch(...items.slice(at, at + BATCH).map(request))) {
			answers.push(answer as Answer)
		}
	}

	return answers
}

const blank = (text: string, edits: Edit[]) =>
	edits.reduce(
		(current, { start, end }) =>
			current.slice(0, start) + current.slice(start, end).replaceAll(/[^\r\n]/g, ' ') + current.slice(end),
		text,
	)

const openProject = ({ api, root, read, runExternalCode }: Session, config: string, edits: Edit[]) => {
	const virtualConfig = join(dirname(config), `${basename(config, '.json')}.unoptional.json`)
	const files: Record<string, string> = {
		[virtualConfig]: JSON.stringify({ extends: `./${basename(config)}`, compilerOptions: strictness }),
	}

	for (const [file, own] of Map.groupBy(edits, edit => edit.file)) {
		files[file] = blank(read(file), own)
	}
	const snapshot = api.createSnapshot({ openProjects: [virtualConfig], fileSystem: { kind: 'layer', files } })
	const project = snapshot.getConfiguredProject(virtualConfig)

	if (!project) {
		throw new UsageError(`TypeScript cannot open ${relative(root, config)}.`)
	}
	const { checker, program } = project

	const types = createTypes(checker)
	const isOwn = (file: string) => file.startsWith(`${root}/`) && !file.includes('/node_modules/')

	const fileNames = program.getSourceFileNames().filter(file => isOwn(file) && !/\.d\.[cm]?ts$/.test(file))

	if (!runExternalCode && fileNames.some(file => !/\.[cm]?[jt]sx?$/.test(file))) {
		snapshot.dispose()

		throw new UsageError(
			`${relative(root, config)} uses content mappers, which run code from your dependencies. Pass --runExternalCode to allow that.`,
		)
	}

	// Without its content mapper, a project loses files silently.
	const broken = program.getConfigFileParsingDiagnostics().find(({ text }) => text.includes('content mapper'))

	if (runExternalCode && broken) {
		snapshot.dispose()

		throw new UsageError(`${relative(root, config)}: ${broken.text}`)
	}

	return {
		types,
		/** Files of the workspace in this program, without declaration files. */
		fileNames,
		parse: (names: string[]): SourceFile[] =>
			askAll(api, names, name => program.getSourceFile.gen(name)).filter(file => file !== undefined),
		...createLookups(api, checker, program, types),
		dispose: () => {
			snapshot.dispose()
		},
	}
}

const createLookups = (api: API, checker: Checker, program: Program, types: Types) => {
	const definitions = new Map<number, Definition[]>()
	const ownTypes = new Map<number, string[]>()

	const definitionsOfSymbol = (symbol: Symbol | undefined): Definition[] => {
		if (!symbol) {
			return []
		}
		const known = definitions.get(symbol.id)

		if (known) {
			return known
		}
		const found = symbol.declarations
			.filter(({ path }) => !path.includes('/node_modules/') && !path.startsWith('bundled:'))
			.flatMap(handle => handle.resolve() ?? [])
			.map(node => ({ key: keyOf(node), node }))

		definitions.set(symbol.id, found)

		return found
	}

	const aliased = (symbols: Array<Symbol | undefined>) => {
		const aliases = symbols.flatMap((symbol, at) =>
			symbol && (symbol.flags & SymbolFlags.Alias) !== 0 ? [{ symbol, at }] : [],
		)
		const targets = askAll(api, aliases, ({ symbol }) => checker.getAliasedSymbol.gen(symbol))
		const resolved = [...symbols]

		aliases.forEach(({ at }, index) => {
			resolved[at] = targets[index]
		})

		return resolved
	}

	/** The declarations in this workspace that a type is made of. */
	const ownTypesIn = (type: Type): string[] => {
		const known =
			ownTypes.get(type.id) ??
			types
				.symbolsIn(type)
				.flatMap(definitionsOfSymbol)
				.map(({ key }) => key)

		ownTypes.set(type.id, known)

		return known
	}

	return {
		ownTypesIn,
		/** What each name refers to, seen through imports, re-exports and `{ shorthand }`. */
		definitionsOf: (nodes: Node[]): Definition[][] => {
			const symbols: Array<Symbol | undefined> = nodes.length > 0 ? checker.getSymbolAtLocation(nodes) : []
			const shorthands = nodes.flatMap((node, at) =>
				isShorthandPropertyAssignment(node.parent) ? [{ node: node.parent, at }] : [],
			)

			askAll(api, shorthands, ({ node }) => checker.getShorthandAssignmentValueSymbol.gen(node)).forEach(
				(symbol, index) => {
					const { at } = shorthands[index]!

					symbols[at] = symbol
				},
			)

			return aliased(symbols).map(definitionsOfSymbol)
		},
		definitionsOfSymbol,
		typesOf: (nodes: Node[]): Type[] => (nodes.length > 0 ? checker.getTypeAtLocation(nodes) : []),
		/** The type the surrounding code asks for, where there is one. */
		expectedTypesOf: (nodes: Expression[]): Array<Type | undefined> =>
			askAll(api, nodes, node => checker.getContextualType.gen(node)),
		propertiesOf: (wanted: Array<{ type: Type; name: string }>): Array<Symbol | undefined> =>
			askAll(api, wanted, ({ type, name }) => type.getProperty.gen(name)),
		isOptional: (symbol: Symbol) => (symbol.flags & SymbolFlags.Optional) !== 0,
		typesOfSymbols: (symbols: Symbol[]): Type[] => (symbols.length > 0 ? checker.getTypeOfSymbol(symbols) : []),
		parameterType: (signature: Signature, index: number): Type => checker.getParameterType(signature, index),
		/** True when an import points at a file that TypeScript cannot find. */
		isUnresolved: (specifier: Node): boolean => checker.getSymbolAtLocation(specifier) === undefined,
		/** Type errors in the given files. */
		errorsIn: (names: string[]): readonly Diagnostic[] =>
			names.length > 0 ? program.getSemanticDiagnostics(names) : [],
	}
}
