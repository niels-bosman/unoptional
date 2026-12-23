import type { Expression, Node, SourceFile } from 'typescript/ast'
import { SymbolFlags, type API, type Project, type Symbol, type Type } from 'typescript/sync'
import { listOf, memoize, pairsOf } from '../collections.ts'
import { layersOf } from '../syntax.ts'
import { createAsk } from './ask.ts'
import { createSymbols } from './symbols.ts'
import { uniqueTypes } from './type-loaders.ts'
import { createTypes } from './types.ts'

type Held = { holder: Expression; name: string }
type Flow = { value: Expression; target: Expression }
type ExpectedProperty = { name: string; definitions: string[] }

export type Lookups = ReturnType<typeof createLookups>

const createQuestions = (api: API, { checker }: Project) => {
	const ask = createAsk(api)
	const types = createTypes(ask, checker)
	const symbols = createSymbols(ask, checker)
	const keysOf = (symbol: Symbol) => symbols.definitionsOfSymbol(symbol).map(({ key }) => key)

	return {
		ask,
		types,
		symbols,
		keysOf,
		typesOf: <Item>(items: Item[], nodeIn: (item: Item) => Node) => {
			const nodes = [...new Set(items.map(nodeIn))]
			const types = new Map(nodes.length > 0 ? pairsOf(nodes, checker.getTypeAtLocation(nodes)) : [])

			return items.flatMap(item => listOf(types.get(nodeIn(item))).map((type): [Item, Type] => [item, type]))
		},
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
		workspaceTypesIn: memoize(
			(type: Type) => type.id,
			type => types.symbolsIn(type).flatMap(keysOf),
		),
	}
}

type Questions = ReturnType<typeof createQuestions>

const createValueLookups = ({ propertiesOf, types, typesOf }: Questions, { checker }: Project) => ({
	possiblyAbsent: <Item>(items: Item[], valuesIn: (item: Item) => Expression[]): ReadonlySet<Item> => {
		const layers = items.flatMap(item =>
			valuesIn(item)
				.flatMap(layersOf)
				.map(node => ({ item, node })),
		)
		const absent = typesOf(layers, ({ node }) => node).filter(([, type]) => !types.isPresent(type))

		return new Set(absent.map(([{ item }]) => item))
	},
	mayHold: <Item extends Held>(items: Item[]): Item[] =>
		typesOf(items, ({ holder }) => holder)
			.filter(([{ name }, type]) => types.isAny(type) || types.propertyNamesOf(type).includes(name))
			.map(([item]) => item),
	surelyHold: <Item extends Held>(items: Item[]): Item[] => {
		const held = typesOf(items, ({ holder }) => holder).map(([item, type]) => ({ item, name: item.name, type }))
		const required = propertiesOf(held).filter(([, { flags }]) => (flags & SymbolFlags.Optional) === 0)
		const found = required.length > 0 ? checker.getTypeOfSymbol(required.map(([, property]) => property)) : []

		return pairsOf(required, found)
			.filter(([, type]) => types.isPresent(type))
			.map(([[{ item }]]) => item)
	},
})

const createExpectationLookups = (questions: Questions) => {
	const { expectedTypesOf, keysOf, propertiesOf, types, typesOf, workspaceTypesIn } = questions

	const expectedAmong = (values: Expression[], wanted: ReadonlySet<string>) => {
		const expectations = expectedTypesOf(values, value => value)

		types.loadNeighbours(expectations.map(([, expected]) => expected))

		return expectations.filter(([, expected]) => workspaceTypesIn(expected).some(key => wanted.has(key)))
	}

	return {
		expectedCallsOf: <Item>(items: Item[], nodeIn: (item: Item) => Expression) =>
			expectedTypesOf(items, nodeIn).map(([item, expected]): [Item, 'checked' | 'unchecked'] => [
				item,
				types.isCalledUnchecked(expected) ? 'unchecked' : 'checked',
			]),
		expectedPropertiesOf: <Item>(
			literals: Item[],
			nodeIn: (item: Item) => Expression,
			names: ReadonlySet<string>,
		): Array<[Item, ExpectedProperty[]]> => {
			const expectations = types.valuesExpectedIn(expectedTypesOf(literals, nodeIn))
			const unique = uniqueTypes(expectations.map(([, type]) => type))

			types.loadProperties(unique)
			const wanted = unique.flatMap(type =>
				types
					.propertyNamesOf(type)
					.filter(name => names.has(name))
					.map(name => ({ type, name })),
			)
			const found = propertiesOf(wanted).map(([{ name, type }, property]) => ({
				type: type.id,
				name,
				definitions: keysOf(property),
			}))
			const byType = Map.groupBy(found, ({ type }) => type)

			return expectations.map(([item, type]) => [item, byType.get(type.id) ?? []])
		},
		typesExpectedAt: (values: Expression[], among: ReadonlySet<string>): string[] =>
			expectedAmong(values, among).flatMap(([, expected]) => workspaceTypesIn(expected)),
		typesFilledUnchecked: (flows: Flow[], among: ReadonlySet<string>): string[] => {
			const expected = new Map(expectedAmong([...new Set(flows.map(({ target }) => target))], among))
			const relevant = flows.flatMap(flow => listOf(expected.get(flow.target)).map(type => ({ ...flow, type })))
			const arriving = typesOf(relevant, ({ value }) => value).filter(
				([{ target, type, value }, actual]) => value !== target || actual.id !== type.id,
			)

			types.loadContents(arriving.map(([, actual]) => actual))

			return arriving.filter(([, actual]) => types.isUnchecked(actual)).flatMap(([{ type }]) => workspaceTypesIn(type))
		},
	}
}

export const createLookups = (api: API, project: Project) => {
	const questions = createQuestions(api, project)
	const { ask, symbols } = questions

	return {
		parse: (names: string[]): SourceFile[] =>
			ask(names, name => project.program.getSourceFile.gen(name)).flatMap(listOf),
		definitionsOf: symbols.definitionsOf,
		...createValueLookups(questions, project),
		...createExpectationLookups(questions),
	}
}
