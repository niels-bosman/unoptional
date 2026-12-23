import {
	isBinaryExpression,
	isCallExpression,
	isConditionalExpression,
	isJsxAttributes,
	isJsxSpreadAttribute,
	isNewExpression,
	isParenthesizedExpression,
	isPropertyAccessExpression,
	isSpreadAssignment,
	type Node,
} from 'typescript/ast'
import { calleeName, isHandwritten, isMadeByMapper, textOf } from '../syntax.ts'
import type { Literal } from './literals.ts'
import type { Survey } from './survey.ts'

export type Supplier = { literal: Literal; survey: Survey }

const isPartOfSpread = ({ parent }: Node): boolean =>
	isSpreadAssignment(parent) ||
	isJsxSpreadAttribute(parent) ||
	((isParenthesizedExpression(parent) || isBinaryExpression(parent) || isConditionalExpression(parent)) &&
		isPartOfSpread(parent))

const calleeOf = ({ parent }: Literal) =>
	isCallExpression(parent) || isNewExpression(parent) ? calleeName(parent.expression) : ''

export const isMarkup = (literal: Literal) => isJsxAttributes(literal) || isMadeByMapper(calleeOf(literal))

const isPlainElement = (literal: Literal) => {
	const { parent } = literal

	if (isJsxAttributes(literal)) {
		return 'tagName' in parent && /^[a-z][a-z\d]*$/.test(textOf(parent.tagName))
	}

	return (
		isCallExpression(parent) &&
		isCallExpression(parent.expression) &&
		parent.expression.arguments.some(
			element => isPropertyAccessExpression(element) && calleeName(element.expression) === '__VLS_intrinsics',
		)
	)
}

const isSupplier = ({ literal, survey }: Supplier) =>
	!isPlainElement(literal) &&
	!isPartOfSpread(literal) &&
	calleeOf(literal) !== 'withDefaults' &&
	(isHandwritten(literal, survey.file) || isMarkup(literal))

export const suppliersIn = (surveys: Survey[]) =>
	surveys.flatMap(survey => survey.literals.map((literal): Supplier => ({ literal, survey }))).filter(isSupplier)
