import type { Expression, Node, SourceFile } from 'typescript/ast'
import {
	SymbolFlags,
	type API,
	type Diagnostic,
	type Project,
	type Signature,
	type Symbol,
	type Type,
} from 'typescript/sync'
import { listOf, memoize, pairsOf } from '../collections.ts'
import { createAsk } from './ask.ts'
import { createSymbols } from './symbols.ts'
import { createTypes } from './types.ts'

export type Lookups = ReturnType<typeof createLookups>

export const createLookups = (api: API, { checker, program }: Project) => {
	const ask = createAsk(api)
	const types = createTypes(ask, checker)
	const { definitionsOf, definitionsOfSymbol } = createSymbols(ask, checker)

	return {
		types,
		definitionsOf,
		definitionsOfSymbol,
		parse: (names: string[]): SourceFile[] => ask(names, name => program.getSourceFile.gen(name)).flatMap(listOf),
		ownTypesIn: memoize(
			(type: Type) => type.id,
			type =>
				types
					.symbolsIn(type)
					.flatMap(definitionsOfSymbol)
					.map(({ key }) => key),
		),
		typesOf: <Item>(items: Item[], nodeIn: (item: Item) => Node) =>
			items.length > 0 ? pairsOf(items, checker.getTypeAtLocation(items.map(nodeIn))) : [],
		expectedTypesOf: <Item>(items: Item[], nodeIn: (item: Item) => Expression) =>
			pairsOf(
				items,
				ask(items, item => checker.getContextualType.gen(nodeIn(item))),
			),
		propertiesOf: <Item extends { type: Type; name: string }>(items: Item[]) =>
			pairsOf(
				items,
				ask(items, ({ name, type }) => type.getProperty.gen(name)),
			),
		typesOfSymbols: <Item>(items: Item[], symbolIn: (item: Item) => Symbol) =>
			items.length > 0 ? pairsOf(items, checker.getTypeOfSymbol(items.map(symbolIn))) : [],
		isOptional: ({ flags }: Symbol) => (flags & SymbolFlags.Optional) !== 0,
		parameterTypesOf: (signature: Signature): Type[] =>
			signature.parameters.map((_, at) => checker.getParameterType(signature, at)),
		errorsIn: (names: string[]): readonly Diagnostic[] =>
			names.length > 0 ? program.getSemanticDiagnostics(names) : [],
	}
}
