import {
	isCallExpression,
	isInterfaceDeclaration,
	isParameterDeclaration,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isPropertySignatureDeclaration,
	isTypeLiteralNode,
	SyntaxKind,
	type Node,
	type SourceFile,
} from 'typescript/ast'
import type { Edit } from './compiler.ts'
import { isFunctionNode, keyOf, nameText, originalPosition, originalStart } from './syntax.ts'

/** Something declared optional, together with the edit that makes it required. */
export type Candidate = {
	key: string
	kind: 'parameter' | 'property' | 'schema'
	name: string
	file: string
	/** Offset in the file as the author wrote it. */
	start: number
	/** Undefined for a default without a written type, where removing the default removes the type too. */
	edit: Edit | undefined
	hasDefault: boolean
	/** Which function takes the parameter, and at what position. */
	parameter?: { function: string; index: number }
	/** The types that a property is declared in, innermost first. */
	owners: string[]
}

export const isTypeOwner = (node: Node) =>
	isInterfaceDeclaration(node) || isTypeLiteralNode(node) || node.kind === SyntaxKind.TypeAliasDeclaration

export const ownersOf = (node: Node): string[] => {
	const owners: string[] = []

	for (let current: Node | undefined = node; current; current = current.parent) {
		if (isTypeOwner(current)) {
			owners.push(keyOf(current))
		}
	}

	return owners
}

/**
 * The part of a schema that makes a property optional:
 * `Type.Optional(…)`, `v.optional(…)` or the call at the end of `z.string().optional()`.
 */
const optionalPart = (value: Node): [start: number, end: number] | undefined => {
	if (!isCallExpression(value) || !isPropertyAccessExpression(value.expression)) {
		return
	}
	const { arguments: given, expression: callee } = value
	const { expression: target, name } = callee

	if (given.length === 1 && (name.text === 'Optional' || name.text === 'optional')) {
		return [callee.getStart(), callee.end]
	}

	return given.length === 0 && name.text === 'optional' ? [target.end, value.end] : undefined
}

export const candidatesIn = (file: SourceFile) => {
	const editOf = (start: number, end: number): Edit | undefined => {
		const from = originalPosition(file, start)

		return from === undefined ? undefined : { file: file.fileName, start: from, end: from + end - start }
	}

	return (node: Node): Candidate | undefined => {
		const start = originalStart(node, file)

		if (start === undefined) {
			return
		}
		const shared = { key: keyOf(node), file: file.fileName, start, hasDefault: false, owners: ownersOf(node) }

		if (isPropertySignatureDeclaration(node)) {
			const token = node.postfixToken
			const name = nameText(node.name)

			return token?.kind === SyntaxKind.QuestionToken && name !== undefined
				? { ...shared, kind: 'property', name, edit: editOf(token.end - 1, token.end) }
				: undefined
		}

		if (isPropertyAssignment(node)) {
			const part = optionalPart(node.initializer)
			const name = nameText(node.name)

			return part && name !== undefined ? { ...shared, kind: 'schema', name, edit: editOf(...part) } : undefined
		}

		if (!isParameterDeclaration(node) || !isFunctionNode(node.parent)) {
			return
		}
		const { initializer, name, parent, questionToken, type } = node

		if (!questionToken && !initializer) {
			return
		}
		const typed = initializer && type ? editOf(type.end, initializer.end) : undefined

		return {
			...shared,
			kind: 'parameter',
			name: nameText(name) ?? 'options',
			hasDefault: initializer !== undefined,
			edit: questionToken ? editOf(questionToken.end - 1, questionToken.end) : typed,
			parameter: { function: keyOf(parent), index: parent.parameters.indexOf(node) },
		}
	}
}
