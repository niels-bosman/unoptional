import {
	isJsxAttribute,
	isJsxExpression,
	isJsxSpreadAttribute,
	isPropertyAssignment,
	isSpreadAssignment,
	type Expression,
	type JsxAttributes,
	type ObjectLiteralExpression,
} from 'typescript/ast'
import { listOf } from '../collections.ts'

export type Literal = ObjectLiteralExpression | JsxAttributes
export type Property = Literal['properties'][number]

export const propertiesIn = (literal: Literal): Property[] => [...literal.properties]

export const spreadsOf = (property: Property): Expression[] =>
	isSpreadAssignment(property) || isJsxSpreadAttribute(property) ? [property.expression] : []

export const valuesOf = (property: Property): Expression[] => {
	if (isPropertyAssignment(property)) {
		return [property.initializer]
	}

	return isJsxAttribute(property)
		? listOf(property.initializer)
				.filter(isJsxExpression)
				.flatMap(({ expression }) => listOf(expression))
		: []
}
