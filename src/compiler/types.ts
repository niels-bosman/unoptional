import { TypeFlags, type Checker, type Signature, type Symbol, type Type } from 'typescript/sync'
import { listOf, memoize } from '../collections.ts'
import type { Ask } from './ask.ts'
import { createLoaders, SEARCH_DEPTH } from './type-loaders.ts'
import { createTypeParts, isAny, isComponent, namesOf, partsOf } from './type-parts.ts'

const NEVER_PRESENT = TypeFlags.Any | TypeFlags.Unknown | TypeFlags.Undefined | TypeFlags.Void | TypeFlags.Never
const GENERIC = TypeFlags.TypeParameter | TypeFlags.IndexedAccess | TypeFlags.Conditional | TypeFlags.Substitution

export type Types = ReturnType<typeof createTypes>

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

export const createTypes = (ask: Ask, checker: Checker) => {
	const unchecked = new Map<number, boolean>()
	const parts = createTypeParts(ask, checker)
	const { argumentsOf, propertyTypesOf } = parts
	const loaders = createLoaders(ask, parts)

	const hidesAny = (type: Type, depth: number): boolean => {
		if (isAny(type) || depth === 0) {
			return isAny(type)
		}
		const known = unchecked.get(type.id)

		if (typeof known === 'boolean') {
			return known
		}
		unchecked.set(type.id, false)

		if (isComponent(type)) {
			return false
		}
		const answer =
			[...partsOf(type), ...argumentsOf(type)].some(part => hidesAny(part, depth - 1)) ||
			propertyTypesOf(type).some(part => hidesAny(part, depth - 1))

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
		...loaders,
		symbolsIn: (type: Type) => symbolsWithin(type, SEARCH_DEPTH),
		withoutNullOrPromise,
	}
}
