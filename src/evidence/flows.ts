import {
	isArrayLiteralExpression,
	isArrowFunction,
	isBinaryExpression,
	isBlock,
	isCallExpression,
	isExpression,
	isIdentifier,
	isJsxExpression,
	isNewExpression,
	isNoSubstitutionTemplateLiteral,
	isNumericLiteral,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isPropertyAssignment,
	isReturnStatement,
	isShorthandPropertyAssignment,
	isStringLiteral,
	isTemplateExpression,
	isVariableDeclaration,
	SyntaxKind,
	type Expression,
	type Node,
	type SourceFile,
} from 'typescript/ast'
import { listOf } from '../collections.ts'
import { isAnyLayerHandwritten, isFunctionNode } from '../syntax.ts'

const isKeywordValue = ({ kind }: Node) =>
	kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword || kind === SyntaxKind.NullKeyword

const isLiteralValue = (node: Node) =>
	isFunctionNode(node) ||
	isObjectLiteralExpression(node) ||
	isArrayLiteralExpression(node) ||
	isStringLiteral(node) ||
	isNumericLiteral(node) ||
	isTemplateExpression(node) ||
	isNoSubstitutionTemplateLiteral(node) ||
	isKeywordValue(node)

const valuesIntoDeclaration = (node: Node): Expression[] => {
	if (isVariableDeclaration(node)) {
		return node.type ? listOf(node.initializer) : []
	}

	if (isParameterDeclaration(node) || isPropertyAssignment(node)) {
		return listOf(node.initializer)
	}

	return isShorthandPropertyAssignment(node) ? [node.name].filter(isIdentifier) : []
}

const valuesIntoExpression = (node: Node): Expression[] => {
	if (isCallExpression(node) || isNewExpression(node)) {
		return [...(node.arguments ?? [])]
	}

	if (isReturnStatement(node) || isJsxExpression(node)) {
		return listOf(node.expression)
	}

	if (isArrowFunction(node)) {
		return isBlock(node.body) ? [] : [node.body].filter(isExpression)
	}

	if (isArrayLiteralExpression(node)) {
		return [...node.elements]
	}

	return isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken ? [node.right] : []
}

export const flowsAt = (node: Node, file: SourceFile) =>
	[...valuesIntoDeclaration(node), ...valuesIntoExpression(node)].filter(
		value => !isLiteralValue(value) && isAnyLayerHandwritten(value, file),
	)
