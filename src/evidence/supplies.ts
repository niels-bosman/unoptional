import {
	isBinaryExpression,
	isCallExpression,
	isConditionalExpression,
	isJsxAttribute,
	isJsxAttributes,
	isJsxExpression,
	isJsxSpreadAttribute,
	isNewExpression,
	isParenthesizedExpression,
	isPropertyAssignment,
	isSpreadAssignment,
	type Expression,
	type JsxAttributes,
	type Node,
	type ObjectLiteralExpression,
} from 'typescript/ast'
import type { Type } from 'typescript/sync'
import type { Project } from '../compiler.ts'
import { calleeName, isMapperName, keyOf, layersOf, nameText, originalStart, siteOf } from '../syntax.ts'
import type { Survey } from '../survey.ts'
import { recordSupply, type Ledger } from './ledger.ts'

export type Literal = ObjectLiteralExpression | JsxAttributes
type Property = Literal['properties'][number]

/** One property that some object, element or tag is asked for, and where to look for its value. */
type Supply = {
	candidates: string[]
	name: string
	literal: Literal
	survey: Survey
	/** The expression after `name:` or `name=`, where the literal spells it out. */
	value: Expression | undefined
	/** The type that has the property if there is a value, or `written` for `wide` and `label="a"`. */
	holder: Type | 'written' | undefined
}

export const spreadOf = (property: Property): Expression | undefined =>
	isSpreadAssignment(property) || isJsxSpreadAttribute(property) ? property.expression : undefined

const nameOf = (property: Property) => ('name' in property ? nameText(property.name) : undefined)

const valueOf = (property: Property): Expression | undefined => {
	if (isPropertyAssignment(property)) {
		return property.initializer
	}
	const initializer = isJsxAttribute(property) ? property.initializer : undefined

	return initializer && isJsxExpression(initializer) ? initializer.expression : undefined
}

/** True for `{ size }` in `{ ...(wide && { size }) }`. The object around it answers for both. */
const isSpreadIn = (node: Node): boolean =>
	isSpreadAssignment(node.parent) ||
	isJsxSpreadAttribute(node.parent) ||
	((isParenthesizedExpression(node.parent) ||
		isBinaryExpression(node.parent) ||
		isConditionalExpression(node.parent)) &&
		isSpreadIn(node.parent))

const calleeOf = ({ parent }: Literal) =>
	isCallExpression(parent) || isNewExpression(parent) ? (calleeName(parent.expression) ?? '') : ''

/** True for the attributes of a JSX element, and for what a content mapper makes of a Vue tag. */
const isMarkup = (literal: Literal) => isJsxAttributes(literal) || isMapperName(calleeOf(literal))

/** False for an object that sets no value for a caller: a content mapper's own, or a list of defaults. */
const isSupplier = (literal: Literal, survey: Survey) => {
	if (isSpreadIn(literal)) {
		return false
	}

	return (
		calleeOf(literal) !== 'withDefaults' && (originalStart(literal, survey.file) !== undefined || isMarkup(literal))
	)
}

/** Looks up which properties of a type are candidates, once per type. */
const candidatesByType = (project: Project, types: Type[], ledger: Ledger) => {
	const wanted = new Set(
		[...ledger.candidates.values()].filter(({ kind }) => kind !== 'parameter').map(({ name }) => name),
	)
	const unique = [...new Map(types.map(type => [type.id, type])).values()]
	const properties = unique.flatMap(type =>
		project.types
			.propertyNamesOf(type)
			.filter(name => wanted.has(name))
			.map(name => ({ type, name })),
	)
	const found = project.propertiesOf(properties).flatMap((property, index) => {
		const { name, type } = properties[index]!
		const candidates = project
			.definitionsOfSymbol(property)
			.map(({ key }) => key)
			.filter(key => ledger.candidates.has(key))

		return candidates.length > 0 ? [{ type: type.id, name, candidates }] : []
	})

	return Map.groupBy(found, ({ type }) => type)
}

/**
 * Records every object literal, JSX element and Vue tag that is asked for a candidate property:
 * whether it sets the property, and whether the value can be `undefined`.
 */
export const recordSupplies = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const literals = surveys.flatMap(survey =>
		survey.literals.filter(literal => isSupplier(literal, survey)).map(literal => ({ literal, survey })),
	)
	const asked = project.expectedTypesOf(literals.map(({ literal }) => literal as Expression)).flatMap((type, index) => {
		const wanted = type && project.types.settled(type)

		// Leaving something out of a `Partial<Box>` says nothing about `Box`.
		return wanted && !project.types.isPartial(wanted) ? [{ ...literals[index]!, type: wanted }] : []
	})
	const candidates = candidatesByType(
		project,
		asked.map(({ type }) => type),
		ledger,
	)
	const relevant = asked.filter(({ type }) => candidates.has(type.id))
	const holders = holderTypes(
		project,
		relevant.map(({ literal }) => literal),
	)
	const supplies = relevant.flatMap(({ literal, survey, type }) =>
		candidates.get(type.id)!.flatMap(({ candidates: all, name }): Supply[] => {
			const property = [...literal.properties].findLast(own => nameOf(own) === name)
			// In a schema, the property itself is the candidate and not a value for it.
			const own = all.filter(key => !property || key !== keyOf(property))
			const value = property && valueOf(property)

			return own.length > 0
				? [
						{
							candidates: own,
							name,
							literal,
							survey,
							value,
							holder: holderOf(project, literal, name, property, holders),
						},
					]
				: []
		}),
	)
	const present = arePresent(project, supplies)

	supplies.forEach(({ candidates: supplied, literal, survey, value }, index) => {
		const kind = survey.isTest ? 'test' : isMarkup(literal) ? 'markup' : 'given'

		for (const candidate of supplied) {
			recordSupply(ledger, candidate, present[index] ? kind : 'missing', siteOf(value ?? literal, survey.file))
		}
	})
}

/** The type of each object literal. JSX attributes have no type of their own, so read their spreads. */
const holderTypes = (project: Project, literals: Literal[]) => {
	const nodes = literals.flatMap(literal =>
		isJsxAttributes(literal) ? [...literal.properties].flatMap(property => spreadOf(property) ?? []) : [literal],
	)

	return new Map(project.typesOf(nodes).map((type, index) => [nodes[index] as Expression | Literal, type]))
}

const holderOf = (
	project: Project,
	literal: Literal,
	name: string,
	property: Property | undefined,
	types: Map<Expression | Literal, Type>,
): Supply['holder'] => {
	if (!isJsxAttributes(literal)) {
		return types.get(literal)
	}
	const properties: Property[] = [...literal.properties]
	const later = properties.slice(property ? properties.indexOf(property) + 1 : 0)
	const last = later
		.flatMap(own => types.get(spreadOf(own) ?? literal) ?? [])
		.findLast(type => project.types.isAny(type) || project.types.propertyNamesOf(type).includes(name))

	return last ?? (property && 'written')
}

/** Tells for each property whether it surely holds a value. */
const arePresent = (project: Project, supplies: Supply[]) => {
	const present = supplies.map(({ holder }) => holder === 'written')
	const held = supplies.flatMap(({ holder, name }, at) =>
		holder !== undefined && holder !== 'written' ? [{ type: holder, name, at }] : [],
	)
	const found = project
		.propertiesOf(held)
		.flatMap((property, index) => (property ? [{ property, at: held[index]!.at }] : []))

	project.typesOfSymbols(found.map(({ property }) => property)).forEach((type, index) => {
		const { at, property } = found[index]!

		present[at] = !project.isOptional(property) && project.types.isPresent(type)
	})
	// `limit: count!` claims a value. Believe it only when `count` has one by itself.
	const values = supplies.flatMap(({ value }, at) => (value ? layersOf(value).map(node => ({ node, at })) : []))

	project.typesOf(values.map(({ node }) => node)).forEach((type, index) => {
		present[values[index]!.at] &&= project.types.isPresent(type)
	})

	return present
}
