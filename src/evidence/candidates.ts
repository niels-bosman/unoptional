import {
	isArrowFunction,
	isCallExpression,
	isFunctionExpression,
	isNoSubstitutionTemplateLiteral,
	isNumericLiteral,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isPrefixUnaryExpression,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertySignatureDeclaration,
	isStringLiteral,
	isTemplateExpression,
	isVariableDeclaration,
	SyntaxKind,
	type Expression,
	type Node,
	type ParameterDeclaration,
	type PropertyAssignment,
	type PropertySignatureDeclaration,
	type SourceFile,
} from 'typescript/ast'
import { listOf } from '../collections.ts'
import type { Edit } from '../compiler/index.ts'
import {
	isFunctionNode,
	isHandwritten,
	isInSource,
	keyOf,
	nameOf,
	originalPosition,
	originalStart,
	type FunctionNode,
} from '../syntax.ts'
import { typeOwnersOf } from './type-owners.ts'

type Rewrite = Edit & { text: string; declaration: string }
type Change = { blanks: Edit[]; advice: string; rewrites: Rewrite[] }
type Shared = Change & { key: string; name: string; file: string; start: number }

export type ParameterCandidate = Shared & {
	kind: 'parameter'
	receiver: string
	index: number
	earlierOptionals: string[]
}
type PropertyCandidate = Shared & { kind: 'property'; owners: string[] }
type SchemaCandidate = Shared & { kind: 'schema' }

export type Candidate = ParameterCandidate | PropertyCandidate | SchemaCandidate

type Span = { start: number; end: number }

const editsOf = (file: SourceFile, { end, start }: Span): Edit[] => {
	const from = originalPosition(file, start)

	return isInSource(from) ? [{ file: file.fileName, start: from, end: from + end - start }] : []
}

const rewritesOf = (file: SourceFile, declaration: Node, span: Span, text: string): Rewrite[] =>
	editsOf(file, span).map(edit => ({
		...edit,
		text,
		declaration: file.text.slice(declaration.getStart(file), span.end),
	}))

const removal = (file: SourceFile, declaration: Node, span: Span, advice: string): Change => ({
	advice,
	blanks: editsOf(file, span),
	rewrites: rewritesOf(file, declaration, span, ''),
})

const removalOfMark = (file: SourceFile, declaration: Node, mark: Node) =>
	removal(file, declaration, { start: mark.end - 1, end: mark.end }, 'remove the `?`')

const identityOf = (node: Node, file: SourceFile, name = nameOf(node)) => ({
	key: keyOf(node),
	name,
	file: file.fileName,
	start: originalStart(node, file),
})

const typeOfLiteral = (value: Expression): string => {
	if (isPrefixUnaryExpression(value) && value.operator === SyntaxKind.MinusToken) {
		return typeOfLiteral(value.operand)
	}

	if (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value) || isTemplateExpression(value)) {
		return 'string'
	}

	if (value.kind === SyntaxKind.TrueKeyword || value.kind === SyntaxKind.FalseKeyword) {
		return 'boolean'
	}

	return isNumericLiteral(value) ? 'number' : ''
}

const takesTypesFromContext = (node: FunctionNode) =>
	isObjectLiteralExpression(node.parent) ||
	((isArrowFunction(node) || isFunctionExpression(node)) && !(isVariableDeclaration(node.parent) && !node.parent.type))

const removalOfDefault = (file: SourceFile, node: ParameterDeclaration, value: Expression): Change => {
	if (node.type) {
		return removal(file, node, { start: node.type.end, end: value.end }, 'remove the default')
	}

	if (!/\.[cm]?tsx?$/.test(file.fileName)) {
		return { advice: 'remove the default', blanks: [], rewrites: [] }
	}
	const type = isFunctionNode(node.parent) && takesTypesFromContext(node.parent) ? '' : typeOfLiteral(value)

	return type === ''
		? { advice: 'replace the default by a type', blanks: [], rewrites: [] }
		: {
				advice: `replace the default by \`: ${type}\``,
				blanks: [],
				rewrites: rewritesOf(file, node, { start: node.name.end, end: value.end }, `: ${type}`),
			}
}

const parameterIn = (file: SourceFile, node: ParameterDeclaration): ParameterCandidate[] => {
	const { initializer, parent, questionToken } = node

	if (!isFunctionNode(parent)) {
		return []
	}
	const changes = questionToken
		? [removalOfMark(file, node, questionToken)]
		: listOf(initializer).map(value => removalOfDefault(file, node, value))
	const index = parent.parameters.indexOf(node)
	const earlierOptionals = parent.parameters.slice(0, index).filter(earlier => earlier.questionToken)

	return changes.map(change => ({
		...identityOf(node, file, nameOf(node) || 'options'),
		...change,
		kind: 'parameter',
		receiver: keyOf(parent),
		index,
		earlierOptionals: earlierOptionals.map(keyOf),
	}))
}

const propertyIn = (file: SourceFile, node: PropertySignatureDeclaration): PropertyCandidate[] =>
	listOf(node.postfixToken)
		.filter(({ kind }) => kind === SyntaxKind.QuestionToken && nameOf(node) !== '')
		.map(mark => ({
			...identityOf(node, file),
			...removalOfMark(file, node, mark),
			kind: 'property',
			owners: typeOwnersOf(node),
		}))

const optionalSchemaSpans = (value: Expression): Span[] => {
	if (!isCallExpression(value) || !isPropertyAccessExpression(value.expression)) {
		return []
	}
	const { arguments: given, expression: callee } = value
	const { expression: target, name } = callee

	if (given.length === 1 && (name.text === 'Optional' || name.text === 'optional')) {
		return [{ start: callee.getStart(), end: callee.end }]
	}

	return given.length === 0 && name.text === 'optional' ? [{ start: target.end, end: value.end }] : []
}

const schemaIn = (file: SourceFile, node: PropertyAssignment): SchemaCandidate[] =>
	optionalSchemaSpans(node.initializer)
		.filter(() => nameOf(node) !== '')
		.map(span => ({
			...identityOf(node, file),
			kind: 'schema',
			blanks: editsOf(file, span),
			advice: 'remove `optional`',
			rewrites: [],
		}))

export const candidatesAt = (node: Node, file: SourceFile): Candidate[] => {
	if (isParameterDeclaration(node)) {
		return isHandwritten(node, file) ? parameterIn(file, node) : []
	}

	if (isPropertySignatureDeclaration(node)) {
		return isHandwritten(node, file) ? propertyIn(file, node) : []
	}

	return isPropertyAssignment(node) && isHandwritten(node, file) ? schemaIn(file, node) : []
}
