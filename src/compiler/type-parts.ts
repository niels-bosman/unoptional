import { ObjectFlags, TypeFlags, type Checker, type Symbol, type Type } from 'typescript/sync'
import { listOf, pairsOf } from '../collections.ts'
import type { Ask } from './ask.ts'

const COMPONENT = /^(?:Define\w*Component|ComponentPublicInstance|FunctionComponent|\w+ExoticComponent)$/
const PLAIN_OBJECT = ObjectFlags.Anonymous | ObjectFlags.ObjectLiteral

export type TypeParts = ReturnType<typeof createTypeParts>

const isPlainObject = (type: Type) => type.isObjectType() && (type.objectFlags & PLAIN_OBJECT) !== 0

const plainPropertiesOf = (type: Type): readonly Symbol[] =>
	type.isObjectType() && isPlainObject(type) && type.getCallSignatures().length === 0 ? type.getProperties() : []

export const isAny = (type: Type) => (type.flags & TypeFlags.Any) !== 0

export const partsOf = (type: Type): readonly Type[] =>
	type.isUnionType() || type.isIntersectionType() ? type.getTypes() : []

export const namesOf = (type: Type) => [type.getAliasSymbol(), type.getSymbol()].flatMap(listOf)

export const isComponent = (type: Type) => namesOf(type).some(({ name }) => COMPONENT.test(name))

export const createTypeParts = (ask: Ask, checker: Checker) => {
	const typeArguments = new Map<number, readonly Type[]>()
	const propertyTypes = new Map<number, readonly Type[]>()

	const loadArguments = (types: Type[]) => {
		const unknown = types.filter(({ id }) => !typeArguments.has(id))
		const references = unknown.filter(type => type.isTypeReference())
		const given = new Map(
			pairsOf(
				references.map(({ id }) => id),
				ask(references, type => checker.getTypeArguments.gen(type)),
			),
		)

		ask(unknown, type => type.getAliasTypeArguments.gen())

		for (const type of unknown) {
			typeArguments.set(type.id, [...(given.get(type.id) ?? []), ...type.getAliasTypeArguments()])
		}
	}

	const loadPropertyTypes = (types: Type[]) => {
		const unknown = types.filter(({ id }) => !propertyTypes.has(id))
		const plain = unknown.filter(isPlainObject)

		ask(plain, type => type.getCallSignatures.gen())
		ask(
			plain.filter(type => type.getCallSignatures().length === 0),
			type => type.getProperties.gen(),
		)
		const properties = plain.flatMap(type => plainPropertiesOf(type).map(property => ({ id: type.id, property })))
		const found = properties.length > 0 ? checker.getTypeOfSymbol(properties.map(({ property }) => property)) : []
		const byType = Map.groupBy(pairsOf(properties, found), ([{ id }]) => id)

		for (const { id } of unknown) {
			propertyTypes.set(
				id,
				(byType.get(id) ?? []).map(([, type]) => type),
			)
		}
	}

	return {
		loadArguments,
		loadPropertyTypes,
		argumentsOf: (type: Type) => {
			loadArguments([type])

			return typeArguments.get(type.id) ?? []
		},
		propertyTypesOf: (type: Type) => {
			loadPropertyTypes([type])

			return propertyTypes.get(type.id) ?? []
		},
	}
}
