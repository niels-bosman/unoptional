import {
	isArrayLiteralExpression,
	isCallExpression,
	isExportAssignment,
	isExportSpecifier,
	isExpression,
	isExpressionStatement,
	isImportClause,
	isImportSpecifier,
	isJsxClosingElement,
	isJsxOpeningElement,
	isJsxSelfClosingElement,
	isNewExpression,
	isNonNullExpression,
	isParenthesizedExpression,
	isPartOfTypeNode,
	isPropertyAccessExpression,
	isShorthandPropertyAssignment,
	isTypeQueryNode,
	type CallExpression,
	type Expression,
	type NewExpression,
	type Node,
} from 'typescript/ast'
import { calleeName, isMadeByMapper } from '../syntax.ts'
import type { Name } from './survey.ts'
import { tagAt, type Template } from './templates.ts'

export type Use =
	| { kind: 'mention' }
	| { kind: 'export' }
	| { kind: 'markup' }
	| { kind: 'wrapped' }
	| { kind: 'call'; call: CallExpression | NewExpression }
	| { kind: 'value'; node: Expression }

const MENTION: Use = { kind: 'mention' }

const valueUse = (node: Node): Use => (isExpression(node) ? { kind: 'value', node } : MENTION)

const isInMapperHelper = (node: Node) =>
	isCallExpression(node.parent) &&
	isMadeByMapper(calleeName(node.parent.expression)) &&
	node.parent.arguments[0] === node

const outermostOf = (node: Node): Node => {
	const { parent } = node
	const isWrapped =
		isParenthesizedExpression(parent) ||
		isNonNullExpression(parent) ||
		(isPropertyAccessExpression(parent) && parent.name === node) ||
		isInMapperHelper(node)

	return isWrapped ? outermostOf(parent) : node
}

const isDeclaredBy = (name: Name) =>
	'name' in name.parent && name.parent.name === name && !isPropertyAccessExpression(name.parent)

const isOnlyNamed = (name: Name) => {
	const { parent } = name

	return (
		isImportSpecifier(parent) ||
		isImportClause(parent) ||
		isTypeQueryNode(parent) ||
		isJsxClosingElement(parent) ||
		isPartOfTypeNode(name) ||
		isDeclaredBy(name)
	)
}

const isTagName = (name: Name) =>
	(isJsxOpeningElement(name.parent) || isJsxSelfClosingElement(name.parent)) && name.parent.tagName === name

const isMarkedAsUsedByMapper = ({ parent }: Node) =>
	isArrayLiteralExpression(parent) && isExpressionStatement(parent.parent)

const useOfExpression = (name: Name): Use => {
	const node = outermostOf(name)
	const { parent } = node

	if (isMarkedAsUsedByMapper(node)) {
		return MENTION
	}

	if ((isCallExpression(parent) || isNewExpression(parent)) && parent.expression === node) {
		return { kind: 'call', call: parent }
	}

	if (isPropertyAccessExpression(parent) && parent.expression === node) {
		return /^(?:apply|bind|call)$/.test(parent.name.text) ? valueUse(node) : MENTION
	}
	const isWrapped =
		isCallExpression(parent) &&
		parent.arguments[0] === node &&
		/^(?:memo|forwardRef)$/.test(calleeName(parent.expression))

	return isWrapped ? { kind: 'wrapped' } : valueUse(node)
}

export const useOf = (name: Name, start: number, template: Template): Use => {
	if (isExportSpecifier(name.parent) || isExportAssignment(name.parent)) {
		return { kind: 'export' }
	}

	if (isOnlyNamed(name)) {
		return isShorthandPropertyAssignment(name.parent) ? valueUse(name) : MENTION
	}
	const tag = tagAt(template, start)

	if (isTagName(name) || tag === 'opening') {
		return { kind: 'markup' }
	}

	return tag === 'closing' ? MENTION : useOfExpression(name)
}
