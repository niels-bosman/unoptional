import { ObjectFlags, TypeFlags, type Checker, type Signature, type Symbol, type Type } from 'typescript/sync'
import { listOf, memoize } from '../collections.ts'

const NEVER_PRESENT = TypeFlags.Any | TypeFlags.Unknown | TypeFlags.Undefined | TypeFlags.Void | TypeFlags.Never
const GENERIC = TypeFlags.TypeParameter | TypeFlags.IndexedAccess | TypeFlags.Conditional | TypeFlags.Substitution
const PLAIN_OBJECT = ObjectFlags.Anonymous | ObjectFlags.ObjectLiteral
const SEARCH_DEPTH = 4
const COMPONENT = /^(?:Define\w*Component|ComponentPublicInstance|FunctionComponent|\w+ExoticComponent)$/

export type Types = ReturnType<typeof createTypes>

const partsOf = (type: Type): readonly Type[] =>
	type.isUnionType() || type.isIntersectionType() ? type.getTypes() : []

const namesOf = (type: Type) => [type.getAliasSymbol(), type.getSymbol()].flatMap(listOf)

const isAny = (type: Type) => (type.flags & TypeFlags.Any) !== 0

const plainPropertiesOf = (type: Type): readonly Symbol[] =>
	type.isObjectType() && (type.objectFlags & PLAIN_OBJECT) !== 0 && type.getCallSignatures().length === 0
		? type.getProperties()
		: []

const signaturesOf = (type: Type): Signature[] => [
	...(type.isObjectType() ? type.getCallSignatures() : []),
	...partsOf(type).flatMap(signaturesOf),
]

const withoutNullOrPromise = (type: Type) => {
	const value = type.isUnionType() ? type.getNonNullableType() : type
	const [only = value, ...others] = partsOf(value).filter(part => part.getSymbol()?.name !== 'PromiseLike')

	return value.isUnionType() && others.length === 0 ? only : value
}

const createPresence = (checker: Checker) => {
	const answers = new Map<number, boolean>()

	const compute = (type: Type): boolean => {
		if ((type.flags & NEVER_PRESENT) !== 0) {
			return false
		}

		if (type.isUnionType()) {
			return partsOf(type).every(isPresent)
		}

		if (type.isIntersectionType()) {
			return partsOf(type).some(isPresent)
		}

		if ((type.flags & GENERIC) !== 0) {
			return listOf(checker.getBaseConstraintOfType(type)).some(limit => limit.id !== type.id && isPresent(limit))
		}

		return true
	}

	const isPresent = (type: Type): boolean => {
		const known = answers.get(type.id)

		if (typeof known === 'boolean') {
			return known
		}
		answers.set(type.id, true)
		const answer = compute(type)

		answers.set(type.id, answer)

		return answer
	}

	return isPresent
}

export const createTypes = (checker: Checker) => {
	const unchecked = new Map<number, boolean>()

	const argumentsOf = (type: Type): readonly Type[] => [
		...(type.isTypeReference() ? checker.getTypeArguments(type) : []),
		...type.getAliasTypeArguments(),
	]

	const hidesAny = (type: Type, depth: number): boolean => {
		if (isAny(type) || depth === 0) {
			return isAny(type)
		}
		const known = unchecked.get(type.id)

		if (typeof known === 'boolean') {
			return known
		}
		unchecked.set(type.id, false)

		if (namesOf(type).some(({ name }) => COMPONENT.test(name))) {
			return false
		}
		const properties = plainPropertiesOf(type)
		const answer =
			[...partsOf(type), ...argumentsOf(type)].some(part => hidesAny(part, depth - 1)) ||
			(properties.length > 0 && checker.getTypeOfSymbol(properties).some(part => hidesAny(part, depth - 1)))

		unchecked.set(type.id, answer)

		return answer
	}

	const symbolsWithin = (type: Type, depth: number): Symbol[] =>
		depth === 0
			? []
			: [...namesOf(type), ...[...partsOf(type), ...argumentsOf(type)].flatMap(part => symbolsWithin(part, depth - 1))]

	return {
		isAny,
		isPresent: createPresence(checker),
		isPartial: (type: Type) => type.getAliasSymbol()?.name === 'Partial',
		isGeneric: (type: Type) => (type.flags & TypeFlags.TypeParameter) !== 0,
		isUnchecked: (type: Type) => hidesAny(type, SEARCH_DEPTH),
		propertyNamesOf: memoize(
			(type: Type) => type.id,
			type => type.getProperties().map(({ name }) => name),
		),
		signaturesOf,
		symbolsIn: (type: Type) => symbolsWithin(type, SEARCH_DEPTH),
		withoutNullOrPromise,
	}
}
