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
	isPropertyAccessExpression,
	isSatisfiesExpression,
	isSetAccessorDeclaration,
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
	type ParameterDeclaration,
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

/** Names one declaration across projects. Every project parses the same text, so positions agree. */
export const keyOf = (node: Node) => `${node.getSourceFile().fileName}#${node.kind}@${node.pos}-${node.end}`

/** Where a node sits in the file the author wrote, or undefined for code a content mapper made up. */
export const originalStart = (node: Node, file: SourceFile) => originalPosition(file, node.getStart(file))

/** Names a place in the source. Generated code can mention the same place more than once. */
export const siteOf = (node: Node, file: SourceFile) => `${file.fileName}:${originalStart(node, file)}`

export const originalPosition = (file: SourceFile, position: number) => {
	const mapped = file.spanMap?.virtualToOriginalPosition(position)

	if (!mapped) {
		return position
	}

	return mapped.fidelity === SpanMapFidelity.None ? undefined : mapped.position
}

export const nameText = (node: Node | undefined) =>
	node && (isIdentifier(node) || isStringLiteral(node)) ? node.text : undefined

export const hasModifier = (node: Node, kind: SyntaxKind) =>
	'modifiers' in node &&
	Array.isArray(node.modifiers) &&
	node.modifiers.some((modifier: Node) => modifier.kind === kind)

export const isDecorated = (node: Node) => hasModifier(node, SyntaxKind.Decorator)

export const ancestors = function* (node: Node) {
	for (let current: Node | undefined = node.parent; current; current = current.parent) {
		yield current
	}
}

export const isAmbient = (node: Node) =>
	node.getSourceFile().isDeclarationFile ||
	hasModifier(node, SyntaxKind.DeclareKeyword) ||
	[...ancestors(node)].some(parent => hasModifier(parent, SyntaxKind.DeclareKeyword))

/** The expression itself, then everything it wraps in `()`, `!`, `as`, `<T>` or `satisfies`. */
export const layersOf = (node: Expression): Expression[] =>
	isParenthesizedExpression(node) ||
	isNonNullExpression(node) ||
	isAsExpression(node) ||
	isTypeAssertion(node) ||
	isSatisfiesExpression(node)
		? [node, ...layersOf(node.expression)]
		: [node]

/** `foo` in `foo<T>()`, `a.foo<T>()` and `new foo<T>()`. */
export const calleeName = (node: Node) =>
	isIdentifier(node) ? node.text : isPropertyAccessExpression(node) ? node.name.text : undefined

/** Content mappers for Vue give this prefix to everything that they add. */
export const isMapperName = (name: string) => name.startsWith('__VLS_')

export const isThisParameter = (parameter: ParameterDeclaration | undefined) =>
	parameter !== undefined && nameText(parameter.name) === 'this'

export const wordsIn = (text: string) => text.match(/[\p{ID_Start}$_][\p{ID_Continue}$]*/gu) ?? []

/** True for an expression from the source, also when a content mapper put parentheses around it. */
export const isWritten = (node: Expression, file: SourceFile) =>
	layersOf(node).some(layer => originalStart(layer, file) !== undefined)
