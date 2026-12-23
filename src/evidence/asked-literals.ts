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
import type { Type } from 'typescript/sync'
import type { Project } from '../compiler/index.ts'
import { calleeName, isHandwritten, isMadeByMapper, textOf } from '../syntax.ts'
import { type Literal } from './literals.ts'
import type { Survey } from './survey.ts'

export type Asked = { literal: Literal; survey: Survey; type: Type }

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

const isSupplier = (literal: Literal, { file }: Survey) =>
	!isPlainElement(literal) &&
	!isPartOfSpread(literal) &&
	calleeOf(literal) !== 'withDefaults' &&
	(isHandwritten(literal, file) || isMarkup(literal))

export const askedLiterals = (project: Project, surveys: Survey[]): Asked[] => {
	const literals = surveys.flatMap(survey =>
		survey.literals.filter(literal => isSupplier(literal, survey)).map(literal => ({ literal, survey })),
	)

	const expectations = project.expectedTypesOf(literals, ({ literal }) => literal)

	project.types.loadParts(expectations.map(([, expected]) => expected))

	return expectations
		.map(([found, expected]) => ({ ...found, type: project.types.withoutNullOrPromise(expected) }))
		.filter(({ type }) => !project.types.isPartial(type))
}
