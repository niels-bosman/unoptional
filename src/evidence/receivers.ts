import {
	isCallExpression,
	isClassDeclaration,
	isClassExpression,
	isConstructorDeclaration,
	isExportAssignment,
	isFunctionDeclaration,
	isIdentifier,
	isImportTypeNode,
	isMethodDeclaration,
	isModuleBlock,
	isNewExpression,
	isPrivateIdentifier,
	isPropertyAssignment,
	isSetAccessorDeclaration,
	isTypeLiteralNode,
	isTypeReferenceNode,
	isVariableDeclaration,
	NodeFlags,
	SyntaxKind,
	type ConstructorDeclaration,
	type FunctionDeclaration,
	type MethodDeclaration,
	type Node,
	type SetAccessorDeclaration,
	type SourceFile,
	type VariableDeclaration,
} from 'typescript/ast'
import { calleeName, hasModifier, isDecorated, keyOf, nameOf, textOf, walk, type FunctionNode } from '../syntax.ts'
import type { Receiver } from './index-of-names.ts'

export type DeclaredReceiver = {
	receiver: Receiver
	declarations: string[]
	isExported: boolean
	isLeaked: boolean
	isMember: boolean
}

type Host = { name: string; declarations: Node[]; statements: Node[]; isTraceable: boolean; isLeaked: boolean }

const COMPONENT_WRAPPERS = new Set(['memo', 'forwardRef', 'defineAsyncComponent'])

export const isComponentWrapper = (callee: Node) => COMPONENT_WRAPPERS.has(calleeName(callee))

export const variablesHolding = (node: Node): VariableDeclaration[] => {
	const { parent } = node

	if (isCallExpression(parent) && parent.arguments[0] === node && isComponentWrapper(parent.expression)) {
		return variablesHolding(parent)
	}

	return isVariableDeclaration(parent) && parent.initializer === node && isIdentifier(parent.name) ? [parent] : []
}

const isMarkupFile = ({ fileName }: SourceFile) => /\.[jt]sx$/.test(fileName)

const isClassLike = (node: Node) => isClassDeclaration(node) || isClassExpression(node)

const contains = (root: Node, matches: (node: Node) => boolean) => {
	let isFound = false

	walk(root, node => {
		isFound ||= matches(node)
	})

	return isFound
}

const createsItself = (owner: Node) =>
	contains(owner, node => isNewExpression(node) && node.expression.kind === SyntaxKind.ThisKeyword)

const isOverloaded = (fn: FunctionNode) => {
	const name = nameOf(fn)
	let count = 0

	fn.parent.forEachChild(sibling => {
		count += Number(sibling.kind === fn.kind && nameOf(sibling) === name)
	})

	return !fn.body || count > 1
}

const hostOfFunction = (fn: FunctionDeclaration): Host => {
	const name = nameOf(fn)

	return { name, declarations: [fn], statements: [fn], isTraceable: name !== '', isLeaked: name === '' }
}

const hostOfConstructor = ({ parent: owner }: ConstructorDeclaration): Host => {
	const name = nameOf(owner)
	const isLeaked = isDecorated(owner) || name === ''

	return { name, declarations: [owner], statements: [owner], isTraceable: !isLeaked && !createsItself(owner), isLeaked }
}

const hostOfMethod = (fn: MethodDeclaration | SetAccessorDeclaration): Host => {
	const { parent: owner } = fn
	const name = nameOf(fn)

	if (!isClassLike(owner)) {
		return { name, declarations: [], statements: [], isTraceable: false, isLeaked: false }
	}
	const isPrivate = hasModifier(fn, SyntaxKind.PrivateKeyword) || isPrivateIdentifier(fn.name)
	const canBeCalledThroughBase = Boolean(owner.heritageClauses) && !isPrivate
	const isLeaked = isDecorated(owner) || canBeCalledThroughBase

	return {
		name,
		declarations: [fn],
		statements: [],
		isTraceable: isPrivate && isMethodDeclaration(fn) && !isLeaked,
		isLeaked,
	}
}

const hostOfValue = (fn: FunctionNode): Host => {
	const [variable] = variablesHolding(fn)

	if (!variable) {
		const { parent } = fn

		return {
			name: isPropertyAssignment(parent) ? nameOf(parent) : '',
			declarations: [],
			statements: [],
			isTraceable: false,
			isLeaked: isExportAssignment(parent),
		}
	}
	const isConstant = (variable.parent.flags & NodeFlags.Const) !== 0

	return {
		name: textOf(variable.name),
		declarations: [variable],
		statements: [variable.parent.parent],
		isTraceable: isConstant && !variable.type && variable.initializer === fn,
		isLeaked: false,
	}
}

const hostOf = (fn: FunctionNode): Host => {
	if (isFunctionDeclaration(fn)) {
		return hostOfFunction(fn)
	}

	if (isConstructorDeclaration(fn)) {
		return hostOfConstructor(fn)
	}

	return isMethodDeclaration(fn) || isSetAccessorDeclaration(fn) ? hostOfMethod(fn) : hostOfValue(fn)
}

const isInNamespace = ({ parent }: Node) => isModuleBlock(parent)

const startsWithThis = ({ parameters: [first] }: FunctionNode) => Boolean(first) && textOf(first?.name) === 'this'

export const receiverOf = (fn: FunctionNode, file: SourceFile): DeclaredReceiver => {
	const { declarations, isLeaked, isTraceable, name, statements } = hostOf(fn)
	const hasDecorator = isDecorated(fn) || fn.parameters.some(isDecorated)

	return {
		receiver: {
			key: keyOf(fn),
			name,
			file: file.fileName,
			isTraceable: isTraceable && !hasDecorator && !startsWithThis(fn) && !isOverloaded(fn),
			isComponent: isMarkupFile(file) && /^[A-Z]/.test(name),
		},
		declarations: declarations.map(keyOf),
		isExported: statements.some(statement => hasModifier(statement, SyntaxKind.ExportKeyword)),
		isLeaked: isLeaked || hasDecorator,
		isMember: isMethodDeclaration(fn) || isSetAccessorDeclaration(fn) || statements.some(isInNamespace),
	}
}

const namesOwnType = (type: Node) =>
	contains(type, node => isTypeReferenceNode(node) || isTypeLiteralNode(node) || isImportTypeNode(node))

export const canBeEvidence = (fn: FunctionNode, file: SourceFile) =>
	isMarkupFile(file) ||
	Boolean(fn.typeParameters) ||
	variablesHolding(fn).some(({ type }) => type) ||
	fn.parameters.some(
		({ initializer, questionToken, type }) => questionToken || initializer || (type && namesOwnType(type)),
	)
