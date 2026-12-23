import {
	isArrowFunction,
	isAsExpression,
	isConstructorDeclaration,
	isFunctionDeclaration,
	isFunctionExpression,
	isIdentifier,
	isMethodDeclaration,
	isNonNullExpression,
	isParenthesizedExpression,
	isPrivateIdentifier,
	isPropertyAccessExpression,
	isSatisfiesExpression,
	isSetAccessorDeclaration,
	isSourceFile,
	isStringLiteral,
	isTypeAssertion,
	SpanMapFidelity,
	SyntaxKind,
	type ArrowFunction,
	type ConstructorDeclaration,
	type Expression,
	type FunctionDeclaration,
	type FunctionExpression,
	type MethodDeclaration,
	type Node,
	type SetAccessorDeclaration,
	type SourceFile,
} from 'typescript/ast'

export type FunctionNode =
	| ArrowFunction
	| ConstructorDeclaration
	| FunctionDeclaration
	| FunctionExpression
	| MethodDeclaration
	| SetAccessorDeclaration

const NOT_IN_SOURCE = -1

export const isFunctionNode = (node: Node): node is FunctionNode =>
	isArrowFunction(node) ||
	isConstructorDeclaration(node) ||
	isFunctionDeclaration(node) ||
	isFunctionExpression(node) ||
	isMethodDeclaration(node) ||
	isSetAccessorDeclaration(node)

export const walk = (root: Node, visit: (node: Node) => void) => {
	const step = (node: Node) => {
		visit(node)
		node.forEachChild(step)
	}

	step(root)
}

export const ancestorsOf = (node: Node): Node[] => {
	const ancestors: Node[] = []

	for (let current = node; !isSourceFile(current); current = current.parent) {
		ancestors.push(current.parent)
	}

	return ancestors
}

export const keyOf = (node: Node) => `${node.getSourceFile().fileName}#${node.kind}@${node.pos}-${node.end}`

export const fileOfKey = (key: string) => key.slice(0, key.lastIndexOf('#'))

export const originalPosition = (file: SourceFile, position: number) => {
	const mapped = file.spanMap?.virtualToOriginalPosition(position)

	if (!mapped) {
		return position
	}

	return mapped.fidelity === SpanMapFidelity.None ? NOT_IN_SOURCE : mapped.position
}

export const isInSource = (position: number) => position !== NOT_IN_SOURCE

export const originalStart = (node: Node, file: SourceFile) => originalPosition(file, node.getStart(file))

export const isHandwritten = (node: Node, file: SourceFile) => isInSource(originalStart(node, file))

export const siteOf = (node: Node, file: SourceFile) => `${file.fileName}:${originalStart(node, file)}`

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && 'kind' in value

export const textOf = (name: unknown) =>
	isNode(name) && (isIdentifier(name) || isPrivateIdentifier(name) || isStringLiteral(name)) ? name.text : ''

export const nameOf = (declaration: Node) => ('name' in declaration ? textOf(declaration.name) : '')

export const hasModifier = (node: Node, kind: SyntaxKind) =>
	'modifiers' in node &&
	Array.isArray(node.modifiers) &&
	node.modifiers.some((modifier: unknown) => isNode(modifier) && modifier.kind === kind)

export const isDecorated = (node: Node) => hasModifier(node, SyntaxKind.Decorator)

export const isAmbient = (node: Node) =>
	node.getSourceFile().isDeclarationFile ||
	[node, ...ancestorsOf(node)].some(parent => hasModifier(parent, SyntaxKind.DeclareKeyword))

export const layersOf = (node: Expression): Expression[] =>
	isParenthesizedExpression(node) ||
	isNonNullExpression(node) ||
	isAsExpression(node) ||
	isTypeAssertion(node) ||
	isSatisfiesExpression(node)
		? [node, ...layersOf(node.expression)]
		: [node]

export const isAnyLayerHandwritten = (node: Expression, file: SourceFile) =>
	layersOf(node).some(layer => isHandwritten(layer, file))

export const calleeName = (callee: Node) => {
	if (isPropertyAccessExpression(callee)) {
		return callee.name.text
	}

	return isIdentifier(callee) ? callee.text : ''
}

export const isMadeByMapper = (name: string) => name.startsWith('__VLS_')

export const wordsIn = (text: string) => text.match(/[\p{ID_Start}$_][\p{ID_Continue}$]*/gu) ?? []
