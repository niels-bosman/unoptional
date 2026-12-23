import { TypeFlags, type Checker, type Signature, type Symbol, type Type } from 'typescript/sync'
import { listOf, memoize } from '../collections.ts'
import type { Ask } from './ask.ts'
import { createLoaders, SEARCH_DEPTH } from './type-loaders.ts'
import { createTypeParts, isAny, isComponent, namesOf, partsOf } from './type-parts.ts'

const NEVER_PRESENT = TypeFlags.Any | TypeFlags.Unknown | TypeFlags.Undefined | TypeFlags.Void | TypeFlags.Never
const GENERIC = TypeFlags.TypeParameter | TypeFlags.IndexedAccess | TypeFlags.Conditional | TypeFlags.Substitution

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
	const unchecked = Array.from({ length: SEARCH_DEPTH + 1 }, () => new Map<number, boolean>())
	const parts = createTypeParts(ask, checker)
	const { argumentsOf, propertyTypesOf } = parts
	const { loadParts, ...loaders } = createLoaders(ask, parts)

	const hidesAny = (type: Type, depth: number): boolean => {
		if (isAny(type) || depth === 0) {
			return isAny(type)
		}
		const answers = unchecked[depth]
		const answer =
			answers?.get(type.id) ??
			(!isComponent(type) &&
				([...partsOf(type), ...argumentsOf(type)].some(part => hidesAny(part, depth - 1)) ||
					propertyTypesOf(type).some(part => hidesAny(part, depth - 1))))

		answers?.set(type.id, answer)

		return answer
	}

	const symbolsWithin = (type: Type, depth: number): Symbol[] =>
		depth === 0
			? []
			: [...namesOf(type), ...[...partsOf(type), ...argumentsOf(type)].flatMap(part => symbolsWithin(part, depth - 1))]

	const isUnchecked = (type: Type) => hidesAny(type, SEARCH_DEPTH)

	const takesAnything = (signature: Signature) =>
		signature.parameters.some((_, at) => isUnchecked(checker.getParameterType(signature, at)))

	return {
		isAny,
		isPresent: createPresence(checker),
		isUnchecked,
		isCalledUnchecked: (type: Type) => {
			const isGeneric = (type.flags & TypeFlags.TypeParameter) !== 0
			const signatures = isGeneric ? [] : signaturesOf(type)

			return !isGeneric && (signatures.length === 0 || signatures.some(takesAnything))
		},
		propertyNamesOf: memoize(
			(type: Type) => type.id,
			type => type.getProperties().map(({ name }) => name),
		),
		symbolsIn: (type: Type) => symbolsWithin(type, SEARCH_DEPTH),
		valuesExpectedIn: <Item>(expectations: Array<[Item, Type]>) => {
			loadParts(expectations.map(([, expected]) => expected))

			return expectations
				.map(([item, expected]): [Item, Type] => [item, withoutNullOrPromise(expected)])
				.filter(([, type]) => type.getAliasSymbol()?.name !== 'Partial')
		},
		...loaders,
	}
}
