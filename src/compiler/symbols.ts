import { isShorthandPropertyAssignment, type Node } from 'typescript/ast'
import { SymbolFlags, type Checker, type Symbol } from 'typescript/sync'
import { listOf, memoize, pairsOf } from '../collections.ts'
import { keyOf } from '../syntax.ts'
import type { Ask } from './ask.ts'

export type Definition = { key: string; node: Node }

const isOutsideWorkspace = (path: string) => path.includes('/node_modules/') || path.startsWith('bundled:')

export const createSymbols = (ask: Ask, checker: Checker) => {
	const definitionsOfSymbol = memoize(
		(symbol: Symbol) => symbol.id,
		(symbol): Definition[] =>
			symbol.declarations
				.filter(({ path }) => !isOutsideWorkspace(path))
				.flatMap(handle => listOf(handle.resolve()))
				.map(node => ({ key: keyOf(node), node })),
	)

	const symbolsAt = (nodes: Node[]) => {
		const shorthands = nodes.map(({ parent }) => parent).filter(isShorthandPropertyAssignment)
		const values = new Map(
			pairsOf(
				shorthands,
				ask(shorthands, node => checker.getShorthandAssignmentValueSymbol.gen(node)),
			),
		)
		const symbols = nodes.length > 0 ? checker.getSymbolAtLocation(nodes) : []

		return nodes.map((node, at) =>
			isShorthandPropertyAssignment(node.parent) ? listOf(values.get(node.parent)) : listOf(symbols[at]),
		)
	}

	const withoutAliases = (symbols: Symbol[][]) => {
		const aliases = symbols.flat().filter(({ flags }) => (flags & SymbolFlags.Alias) !== 0)
		const targets = new Map(
			pairsOf(
				aliases,
				ask(aliases, symbol => checker.getAliasedSymbol.gen(symbol)),
			),
		)

		return symbols.map(found => found.map(symbol => targets.get(symbol) ?? symbol))
	}

	return {
		definitionsOfSymbol,
		definitionsOf: <Item>(items: Item[], nodeIn: (item: Item) => Node) =>
			pairsOf(
				items,
				withoutAliases(symbolsAt(items.map(nodeIn))).map(symbols => symbols.flatMap(definitionsOfSymbol)),
			),
	}
}
