import { ObjectFlags, TypeFlags, type Checker, type Signature, type Symbol, type Type } from 'typescript/sync'

const NEVER_PRESENT = TypeFlags.Any | TypeFlags.Unknown | TypeFlags.Undefined | TypeFlags.Void | TypeFlags.Never
const GENERIC = TypeFlags.TypeParameter | TypeFlags.IndexedAccess | TypeFlags.Conditional | TypeFlags.Substitution
const PLAIN_OBJECT = ObjectFlags.Anonymous | ObjectFlags.ObjectLiteral
const DEPTH = 4
// Vue and React fill the types of their components with `any`. That says nothing about the props.
const COMPONENT = /^(?:Define\w*Component|ComponentPublicInstance|FunctionComponent|\w+ExoticComponent)$/

export type Types = ReturnType<typeof createTypes>

/** Answers questions about types. Every answer errs towards "cannot tell". */
export const createTypes = (checker: Checker) => {
	const present = new Map<number, boolean>()
	const unchecked = new Map<number, boolean>()

	const partsOf = (type: Type): readonly Type[] =>
		type.isUnionType() || type.isIntersectionType() ? type.getTypes() : []

	const argumentsOf = (type: Type): readonly Type[] => [
		...(type.isTypeReference() ? checker.getTypeArguments(type) : []),
		...type.getAliasTypeArguments(),
	]

	const computePresent = (type: Type): boolean => {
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
			const constraint = checker.getBaseConstraintOfType(type)

			return constraint !== undefined && constraint.id !== type.id && isPresent(constraint)
		}

		return true
	}

	/** True when a value of this type is never `undefined`. */
	const isPresent = (type: Type): boolean => {
		const known = present.get(type.id)

		if (known !== undefined) {
			return known
		}
		// A type that contains itself is decided by its other parts.
		present.set(type.id, true)
		const answer = computePresent(type)

		present.set(type.id, answer)

		return answer
	}

	const plainPropertiesOf = (type: Type): readonly Symbol[] =>
		type.isObjectType() && (type.objectFlags & PLAIN_OBJECT) !== 0 && type.getCallSignatures().length === 0
			? type.getProperties()
			: []

	/** True when `any` hides somewhere in the type, so TypeScript did not check the whole value. */
	const isUnchecked = (type: Type, depth = DEPTH): boolean => {
		if ((type.flags & TypeFlags.Any) !== 0) {
			return true
		}

		if (depth === 0) {
			return false
		}
		const known = unchecked.get(type.id)

		if (known !== undefined) {
			return known
		}
		unchecked.set(type.id, false)

		if ([type.getAliasSymbol(), type.getSymbol()].some(symbol => symbol && COMPONENT.test(symbol.name))) {
			return false
		}
		const properties = plainPropertiesOf(type)
		const answer =
			[...partsOf(type), ...argumentsOf(type)].some(part => isUnchecked(part, depth - 1)) ||
			(properties.length > 0 && checker.getTypeOfSymbol(properties).some(part => isUnchecked(part, depth - 1)))

		unchecked.set(type.id, answer)

		return answer
	}

	/** The symbols that name this type and the types it is built from. */
	const symbolsIn = (type: Type, depth = DEPTH): Symbol[] =>
		depth === 0
			? []
			: [
					type.getAliasSymbol(),
					type.getSymbol(),
					...[...partsOf(type), ...argumentsOf(type)].flatMap(part => symbolsIn(part, depth - 1)),
				].filter(symbol => symbol !== undefined)

	/** The call signatures of a type, also when it is one option of a union. */
	const signaturesOf = (type: Type): Signature[] => [
		...(type.isObjectType() ? type.getCallSignatures() : []),
		...partsOf(type).flatMap(signaturesOf),
	]

	/** The type without `null`, `undefined` and, in an async function, the promise that it may also return. */
	const settled = (type: Type) => {
		const value = type.isUnionType() ? type.getNonNullableType() : type
		const parts = partsOf(value).filter(part => part.getSymbol()?.name !== 'PromiseLike')

		return value.isUnionType() && parts.length === 1 ? parts[0]! : value
	}

	const propertyNames = new Map<number, string[]>()

	const propertyNamesOf = (type: Type) => {
		const names = propertyNames.get(type.id) ?? type.getProperties().map(({ name }) => name)

		propertyNames.set(type.id, names)

		return names
	}

	return {
		isPresent,
		propertyNamesOf,
		isUnchecked,
		symbolsIn,
		signaturesOf,
		isAny: (type: Type) => (type.flags & TypeFlags.Any) !== 0,
		isPartial: (type: Type) => type.getAliasSymbol()?.name === 'Partial',
		isGeneric: (type: Type) => (type.flags & TypeFlags.TypeParameter) !== 0,
		settled,
	}
}
