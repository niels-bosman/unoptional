import type { Type } from 'typescript/sync'
import type { Ask } from './ask.ts'
import { isAny, isComponent, partsOf, type TypeParts } from './type-parts.ts'

export const SEARCH_DEPTH = 4

export const uniqueTypes = (types: Type[]) => [...new Map(types.map(type => [type.id, type])).values()]

const loadLevels = (types: Type[], loadLevel: (level: Type[]) => Type[]) => {
	const seen = new Set<number>()
	let level = uniqueTypes(types)

	for (let depth = SEARCH_DEPTH; depth > 0 && level.length > 0; depth -= 1) {
		const next = loadLevel(level)

		for (const { id } of level) {
			seen.add(id)
		}
		level = uniqueTypes(next).filter(({ id }) => !seen.has(id))
	}
}

export const createLoaders = (ask: Ask, parts: TypeParts) => {
	const { argumentsOf, loadArguments, loadPropertyTypes, propertyTypesOf } = parts

	const loadNames = (types: Type[]) => {
		ask(types, type => type.getSymbol.gen())
		ask(types, type => type.getAliasSymbol.gen())
	}

	const loadMembers = (types: Type[]) => {
		ask(
			types.filter(type => type.isUnionType() || type.isIntersectionType()),
			type => type.getTypes.gen(),
		)
	}

	const neighboursOf = (type: Type) => [...partsOf(type), ...argumentsOf(type)]

	return {
		loadProperties: (types: Type[]) => {
			ask(uniqueTypes(types), type => type.getProperties.gen())
		},
		loadParts: (types: Type[]) => {
			const unions = uniqueTypes(types).filter(type => type.isUnionType())
			const values = ask(unions, type => type.getNonNullableType.gen())

			loadMembers([...unions, ...values])
			loadNames(uniqueTypes(values.flatMap(partsOf)))
		},
		loadNeighbours: (types: Type[]) => {
			loadLevels(types, level => {
				loadNames(level)
				loadMembers(level)
				loadArguments(level)

				return level.flatMap(neighboursOf)
			})
		},
		loadContents: (types: Type[]) => {
			loadLevels(types, level => {
				const open = level.filter(type => !isAny(type))

				loadNames(open)
				const searched = open.filter(type => !isComponent(type))

				loadMembers(searched)
				loadArguments(searched)
				loadPropertyTypes(searched)

				return searched.flatMap(type => [...neighboursOf(type), ...propertyTypesOf(type)])
			})
		},
	}
}
