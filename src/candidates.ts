import {
	isArrowFunction,
	isCallExpression,
	isFunctionExpression,
	isInterfaceDeclaration,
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
	isTypeLiteralNode,
	isVariableDeclaration,
	SyntaxKind,
	type Expression,
	type Node,
	type SourceFile,
} from 'typescript/ast'
import type { Edit } from './compiler.ts'
import { isFunctionNode, keyOf, nameText, originalPosition, originalStart } from './syntax.ts'

/** How to make a candidate required in the source. */
export type Fix = {
	/** An instruction for a person or a coding agent. */
	advice: string
	/** The same as an edit. Undefined when the right change takes judgement. */
	rewrite?: Edit & {
		text: string
		/** The source from the start of the declaration to the end of the edit, to notice a changed file. */
		declaration: string
	}
}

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
	fix: Fix
	/** True for a parameter with a default, which may come before a required one. */
	hasDefault: boolean
	/** Which function takes the parameter, and at what position. */
	parameter?: { function: string; index: number }
	/** The types that a property is declared in, innermost first. */
	owners: string[]
}

const REMOVE_MARK = 'remove the `?`'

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

/** The type that TypeScript infers for a parameter with this default, when the source alone shows it. */
const typeOfDefault = (value: Expression): string | undefined => {
	const { kind } = value

	if (isPrefixUnaryExpression(value) && value.operator === SyntaxKind.MinusToken) {
		return typeOfDefault(value.operand)
	}

	if (isStringLiteral(value) || isNoSubstitutionTemplateLiteral(value) || isTemplateExpression(value)) {
		return 'string'
	}

	if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword) {
		return 'boolean'
	}

	return isNumericLiteral(value) ? 'number' : undefined
}

/** True when the function can get its parameter types from the place it stands in, as in `const run: Run = …`. */
const hasContext = (node: Node) =>
	isObjectLiteralExpression(node.parent) ||
	((isArrowFunction(node) || isFunctionExpression(node)) &&
		!(isVariableDeclaration(node.parent) && node.parent.type === undefined))

export const candidatesIn = (file: SourceFile) => {
	const editOf = (start: number, end: number): Edit | undefined => {
		const from = originalPosition(file, start)

		return from === undefined ? undefined : { file: file.fileName, start: from, end: from + end - start }
	}

	const fixOf = (advice: string, node: Node, start: number, end: number, text = ''): Fix => {
		const edit = editOf(start, end)
		const declaration = file.text.slice(node.getStart(file), end)

		return edit ? { advice, rewrite: { ...edit, text, declaration } } : { advice }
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
				? {
						...shared,
						kind: 'property',
						name,
						edit: editOf(token.end - 1, token.end),
						fix: fixOf(REMOVE_MARK, node, token.end - 1, token.end),
					}
				: undefined
		}

		if (isPropertyAssignment(node)) {
			const part = optionalPart(node.initializer)
			const name = nameText(node.name)

			// Other programs can send the data that a schema checks, so removing this is for a person to decide.
			return part && name !== undefined
				? { ...shared, kind: 'schema', name, edit: editOf(...part), fix: { advice: 'remove `optional`' } }
				: undefined
		}

		if (!isParameterDeclaration(node) || !isFunctionNode(node.parent)) {
			return
		}
		const { initializer, name, parent, questionToken, type } = node

		if (!questionToken && !initializer) {
			return
		}
		const toFix = (): Fix => {
			if (questionToken) {
				return fixOf(REMOVE_MARK, node, questionToken.end - 1, questionToken.end)
			}

			if (type) {
				return fixOf('remove the default', node, type.end, initializer!.end)
			}
			const inferred = hasContext(parent) ? undefined : typeOfDefault(initializer!)

			if (!/\.[cm]?tsx?$/.test(file.fileName)) {
				return { advice: 'remove the default' }
			}

			return inferred === undefined
				? { advice: 'replace the default by a type' }
				: fixOf(`replace the default by \`: ${inferred}\``, node, name.end, initializer!.end, `: ${inferred}`)
		}
		const typed = initializer && type ? editOf(type.end, initializer.end) : undefined

		return {
			...shared,
			kind: 'parameter',
			name: nameText(name) ?? 'options',
			hasDefault: initializer !== undefined,
			edit: questionToken ? editOf(questionToken.end - 1, questionToken.end) : typed,
			fix: toFix(),
			parameter: { function: keyOf(parent), index: parent.parameters.indexOf(node) },
		}
	}
}
