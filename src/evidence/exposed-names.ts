import {
	SyntaxKind,
	isBlock,
	isCallExpression,
	isConditionalExpression,
	isIdentifier,
	isImportTypeNode,
	isJsxElement,
	isJsxFragment,
	isJsxSelfClosingElement,
	isLiteralTypeNode,
	isParenthesizedExpression,
	isPropertyAccessExpression,
	isQualifiedName,
	isReturnStatement,
	isStringLiteral,
	isVariableDeclaration,
	isYieldExpression,
	type Expression,
	type Node,
	type StringLiteral,
} from 'typescript/ast'
import { listOf } from '../collections.ts'
import { calleeName, isFunctionNode, type FunctionNode } from '../syntax.ts'
import { EVERYTHING, type Import } from './module-links.ts'

const isMarkup = (node: Node) => isJsxElement(node) || isJsxFragment(node) || isJsxSelfClosingElement(node)

const LITERALS = new Set([
	SyntaxKind.NullKeyword,
	SyntaxKind.TrueKeyword,
	SyntaxKind.FalseKeyword,
	SyntaxKind.StringLiteral,
	SyntaxKind.NumericLiteral,
	SyntaxKind.TemplateExpression,
	SyntaxKind.NoSubstitutionTemplateLiteral,
])

const hasFixedType = (value: Expression): boolean => {
	if (isParenthesizedExpression(value)) {
		return hasFixedType(value.expression)
	}

	if (isConditionalExpression(value)) {
		return hasFixedType(value.whenTrue) && hasFixedType(value.whenFalse)
	}

	return isMarkup(value) || LITERALS.has(value.kind)
}

const resultsOf = (body: Node): Expression[] => {
	const results: Expression[] = []

	const step = (node: Node) => {
		if (isReturnStatement(node) || isYieldExpression(node)) {
			results.push(...listOf(node.expression))
		}

		if (!isFunctionNode(node)) {
			node.forEachChild(step)
		}
	}

	step(body)

	return results
}

const hidesItsBody = (fn: FunctionNode) => {
	const { body, type } = fn

	if (fn.kind === SyntaxKind.Constructor) {
		return false
	}

	if (type || !body || fn.kind === SyntaxKind.SetAccessor) {
		return true
	}

	return isBlock(body) ? resultsOf(body).every(hasFixedType) : hasFixedType(body)
}

export const isOnlyAName = (node: Node) => {
	const { parent } = node

	return (
		(isPropertyAccessExpression(parent) && parent.name === node) || (isQualifiedName(parent) && parent.right === node)
	)
}

export const specifiersIn = (node: Node): StringLiteral[] => {
	if (isImportTypeNode(node)) {
		return isLiteralTypeNode(node.argument) ? [node.argument.literal].filter(isStringLiteral) : []
	}
	const loads =
		isCallExpression(node) &&
		(node.expression.kind === SyntaxKind.ImportKeyword || calleeName(node.expression) === 'require')

	return loads ? node.arguments.slice(0, 1).filter(isStringLiteral) : []
}

type Scope = { candidates: ReadonlyMap<Node, string>; imports: Import[] }

export const namesExposedBy = (root: Node, { candidates, imports }: Scope): Set<string> => {
	const names = new Set<string>()

	const step = (node: Node) => {
		if (isMarkup(node)) {
			return
		}

		for (const candidate of listOf(candidates.get(node))) {
			names.add(candidate)
		}

		if (isIdentifier(node)) {
			if (!isOnlyAName(node)) {
				names.add(node.text)
			}
		} else if (isFunctionNode(node) && hidesItsBody(node)) {
			node.forEachChild(child => {
				if (child !== node.body) {
					step(child)
				}
			})
		} else if (isVariableDeclaration(node) && node.type) {
			step(node.type)
		} else {
			for (const specifier of specifiersIn(node)) {
				const local = `import ${specifier.text}`

				imports.push({ local, imported: EVERYTHING, specifier })
				names.add(local)
			}
			node.forEachChild(step)
		}
	}

	step(root)

	return names
}
