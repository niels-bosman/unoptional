import {
	isArrayLiteralExpression,
	isArrowFunction,
	isBinaryExpression,
	isCallExpression,
	isClassDeclaration,
	isClassExpression,
	isConstructorDeclaration,
	isExportAssignment,
	isFunctionDeclaration,
	isIdentifier,
	isImportClause,
	isImportSpecifier,
	isImportTypeNode,
	isExportSpecifier,
	isInterfaceDeclaration,
	isJsxAttributes,
	isJsxExpression,
	isMethodDeclaration,
	isNamespaceExport,
	isNamespaceImport,
	isNewExpression,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isPrivateIdentifier,
	isPropertyAccessExpression,
	isPropertyAssignment,
	isReturnStatement,
	isSetAccessorDeclaration,
	isShorthandPropertyAssignment,
	isStringLiteral,
	isTypeAliasDeclaration,
	isTypeLiteralNode,
	isTypeReferenceNode,
	isVariableDeclaration,
	NodeFlags,
	SyntaxKind,
	type CallExpression,
	type Expression,
	type Identifier,
	type JsxAttributes,
	type Node,
	type ObjectLiteralExpression,
	type PrivateIdentifier,
	type SourceFile,
	type StringLiteral,
	type TypeLiteralNode,
	type VariableDeclaration,
} from 'typescript/ast'
import { candidatesIn, isTypeOwner, type Candidate } from './candidates.ts'
import type { Receiver } from './evidence/ledger.ts'
import {
	ancestors,
	calleeName,
	hasModifier,
	isAmbient,
	isDecorated,
	isFunctionNode,
	isMapperName,
	isThisParameter,
	isWritten,
	keyOf,
	nameText,
	originalStart,
	walk,
	type FunctionNode,
} from './syntax.ts'

export type Name = Identifier | PrivateIdentifier
/** `memo(Base)` or `defineAsyncComponent(() => import('./Base.vue'))`, assigned to a variable. */
export type Wrapped = { variable: VariableDeclaration; wrapped: Node }

/** Everything the evidence needs to know about one file, read in a single pass. */
export type Survey = {
	file: SourceFile
	isTest: boolean
	candidates: Candidate[]
	receivers: Array<Receiver & { declaration: string }>
	/** Functions written in place, such as the callback in `app.get('/', () => …)`. */
	callbacks: Array<{ node: Expression & FunctionNode; receiver: Receiver }>
	names: Map<string, Name[]>
	typeNames: string[]
	typeLiterals: TypeLiteralNode[]
	literals: Array<ObjectLiteralExpression | JsxAttributes>
	/** Expressions that move a value into a place with a declared type. */
	flows: Expression[]
	wrappers: Wrapped[]
	/** Imports and exports that give a declaration another name. */
	renames: Identifier[]
	namespaces: Identifier[]
	specifiers: StringLiteral[]
	dynamicImports: CallExpression[]
}

const componentWrappers = new Set(['memo', 'forwardRef', 'defineAsyncComponent'])
const isLiteralValue = (node: Node) =>
	isFunctionNode(node) ||
	isObjectLiteralExpression(node) ||
	isArrayLiteralExpression(node) ||
	node.kind === SyntaxKind.StringLiteral ||
	node.kind === SyntaxKind.NumericLiteral ||
	node.kind === SyntaxKind.TrueKeyword ||
	node.kind === SyntaxKind.FalseKeyword ||
	node.kind === SyntaxKind.NullKeyword ||
	node.kind === SyntaxKind.TemplateExpression ||
	node.kind === SyntaxKind.NoSubstitutionTemplateLiteral

/** The variable in `const Chip = memo(() => …)` or `const format = () => …`. */
const variableOf = (node: Node): VariableDeclaration | undefined => {
	const { parent } = node

	if (
		isCallExpression(parent) &&
		parent.arguments[0] === node &&
		componentWrappers.has(calleeName(parent.expression) ?? '')
	) {
		return variableOf(parent)
	}

	return isVariableDeclaration(parent) && parent.initializer === node && isIdentifier(parent.name) ? parent : undefined
}

/** A type that other code can name. Content mappers move inline types into aliases of their own. */
const isNamedType = (node: Node) => isTypeOwner(node) && !(isTypeAliasDeclaration(node) && isMapperName(node.name.text))

const isClassLike = (node: Node) => isClassDeclaration(node) || isClassExpression(node)

const isConstant = (variable: VariableDeclaration) => (variable.parent.flags & NodeFlags.Const) !== 0

const isOverloaded = (fn: FunctionNode) => {
	if (!fn.body) {
		return true
	}
	let count = 0

	fn.parent.forEachChild(sibling => {
		const isSame =
			sibling.kind === fn.kind &&
			nameText('name' in sibling ? (sibling.name as Node) : undefined) === nameText('name' in fn ? fn.name : undefined)

		count += Number(isSame)
	})

	return count > 1
}

type Host = {
	name: string | undefined
	/** The node that other code refers to. Absent for a function that only exists in place. */
	declaration?: Node
	/** The node that carries `export`. */
	statement?: Node
	isTraceable?: boolean
	isLeaked?: boolean
}

/** Finds the declaration through which a function is used, and whether that shows every use. */
const hostOf = (fn: FunctionNode): Host => {
	if (isFunctionDeclaration(fn)) {
		const name = fn.name?.text

		return { name, declaration: fn, statement: fn, isTraceable: name !== undefined, isLeaked: name === undefined }
	}
	const owner = fn.parent

	if (isConstructorDeclaration(fn) && isClassLike(owner)) {
		const name = nameText(owner.name)
		const isLeaked = isDecorated(owner) || name === undefined

		return { name, declaration: owner, statement: owner, isTraceable: !isLeaked && !createsItself(owner), isLeaked }
	}

	if (isMethodDeclaration(fn) || isSetAccessorDeclaration(fn)) {
		const name = isPrivateIdentifier(fn.name) ? fn.name.text : nameText(fn.name)

		if (!isClassLike(owner)) {
			return { name }
		}
		const isPrivate = hasModifier(fn, SyntaxKind.PrivateKeyword) || isPrivateIdentifier(fn.name)
		// A base class or interface can call a public method in ways that this class does not show.
		const isLeaked = isDecorated(owner) || (owner.heritageClauses !== undefined && !isPrivate)

		return { name, declaration: fn, isTraceable: isPrivate && isMethodDeclaration(fn) && !isLeaked, isLeaked }
	}
	const variable = variableOf(fn)

	return variable
		? {
				name: nameText(variable.name),
				declaration: variable,
				statement: variable.parent.parent,
				// With a written type, callers follow that type instead of this function.
				isTraceable: isConstant(variable) && !variable.type && variable.initializer === fn,
			}
		: { name: isPropertyAssignment(owner) ? nameText(owner.name) : undefined, isLeaked: isExportAssignment(owner) }
}

const receiverOf = (fn: FunctionNode, file: SourceFile): Receiver & { declaration?: string } => {
	const { name, declaration, statement, isTraceable = false, isLeaked = false } = hostOf(fn)
	const isFunctionDecorated = isDecorated(fn) || fn.parameters.some(isDecorated)

	return {
		key: keyOf(fn),
		name,
		file: file.fileName,
		isTraceable: isTraceable && !isFunctionDecorated && !isThisParameter(fn.parameters[0]) && !isOverloaded(fn),
		isComponent: /\.[jt]sx$/.test(file.fileName) && name !== undefined && /^[A-Z]/.test(name),
		isExported: statement !== undefined && hasModifier(statement, SyntaxKind.ExportKeyword),
		uses: new Set(),
		isPassedAround: false,
		isLeaked: isLeaked || isFunctionDecorated,
		...(declaration && { declaration: keyOf(declaration) }),
	}
}

/**
 * Only callers of these functions can be evidence: components, functions with an optional parameter,
 * and functions that take a type that this workspace may declare.
 */
const isRelevant = (fn: FunctionNode, file: SourceFile) => {
	const { typeParameters, parameters } = fn
	const variable = variableOf(fn)
	let mentionsType = typeParameters !== undefined || variable?.type !== undefined

	for (const parameter of parameters) {
		mentionsType ||= parameter.questionToken !== undefined || parameter.initializer !== undefined

		if (parameter.type && !mentionsType) {
			walk(parameter.type, node => {
				mentionsType ||= isTypeReferenceNode(node) || isTypeLiteralNode(node) || isImportTypeNode(node)
			})
		}
	}

	return mentionsType || /\.[jt]sx$/.test(file.fileName)
}

const createsItself = (owner: Node) => {
	let found = false

	walk(owner, node => {
		found ||= isNewExpression(node) && node.expression.kind === SyntaxKind.ThisKeyword
	})

	return found
}

const flowsInto = (node: Node): Expression[] => {
	if (isVariableDeclaration(node)) {
		return node.type && node.initializer ? [node.initializer] : []
	}

	if (isParameterDeclaration(node) || isReturnStatement(node) || isJsxExpression(node)) {
		const value = isParameterDeclaration(node) ? node.initializer : node.expression

		return value ? [value] : []
	}

	if (isCallExpression(node) || isNewExpression(node)) {
		return [...(node.arguments ?? [])]
	}

	if (isArrowFunction(node)) {
		return node.body.kind === SyntaxKind.Block ? [] : [node.body as Expression]
	}

	if (isPropertyAssignment(node)) {
		return [node.initializer]
	}

	if (isShorthandPropertyAssignment(node)) {
		return [node.name as Identifier]
	}

	if (isArrayLiteralExpression(node)) {
		return [...node.elements]
	}

	return isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken ? [node.right] : []
}

const isGlob = ({ expression }: CallExpression) =>
	isPropertyAccessExpression(expression) &&
	((expression.name.text === 'glob' && expression.expression.kind === SyntaxKind.MetaProperty) ||
		(expression.name.text === 'context' && calleeName(expression.expression) === 'require'))

export const surveyFile = (file: SourceFile, isTest: boolean): Survey => {
	const candidateAt = candidatesIn(file)
	const survey: Survey = {
		file,
		isTest,
		candidates: [],
		receivers: [],
		callbacks: [],
		names: new Map(),
		typeNames: [],
		typeLiterals: [],
		literals: [],
		flows: [],
		wrappers: [],
		renames: [],
		namespaces: [],
		specifiers: [],
		dynamicImports: [],
	}

	const addName = (name: Name) => {
		const known = survey.names.get(name.text)

		if (known) {
			known.push(name)
		} else {
			survey.names.set(name.text, [name])
		}
	}

	walk(file, node => {
		if (isIdentifier(node) || isPrivateIdentifier(node)) {
			addName(node)

			return
		}

		if (isStringLiteral(node)) {
			const { parent } = node

			if ('moduleSpecifier' in parent && parent.moduleSpecifier === node) {
				survey.specifiers.push(node)
			}

			return
		}
		const candidate = isTest ? undefined : candidateAt(node)

		if (candidate && !isAmbient(node)) {
			survey.candidates.push(candidate)
		}
		survey.flows.push(...flowsInto(node).filter(value => !isLiteralValue(value) && isWritten(value, file)))

		if (isFunctionNode(node) && !isTest && isRelevant(node, file)) {
			const { declaration, ...receiver } = receiverOf(node, file)

			if (declaration !== undefined) {
				survey.receivers.push({ ...receiver, declaration })
			} else {
				survey.callbacks.push({ node: node as Expression & FunctionNode, receiver })
			}
		} else if (isObjectLiteralExpression(node) || isJsxAttributes(node)) {
			survey.literals.push(node)
		} else if (isInterfaceDeclaration(node) || isTypeAliasDeclaration(node)) {
			survey.typeNames.push(node.name.text)
		} else if (isTypeLiteralNode(node) && ![...ancestors(node)].some(isNamedType)) {
			survey.typeLiterals.push(node)
		} else if (isImportClause(node) && node.name) {
			survey.renames.push(node.name)
		} else if ((isImportSpecifier(node) || isExportSpecifier(node)) && node.propertyName && isIdentifier(node.name)) {
			survey.renames.push(node.name)
		} else if ((isNamespaceImport(node) || isNamespaceExport(node)) && isIdentifier(node.name)) {
			survey.namespaces.push(node.name)
		} else if (isCallExpression(node)) {
			const loadsModule =
				node.expression.kind === SyntaxKind.ImportKeyword || calleeName(node.expression) === 'require' || isGlob(node)

			if (loadsModule && originalStart(node, file) !== undefined) {
				survey.dynamicImports.push(node)
			}

			if (componentWrappers.has(calleeName(node.expression) ?? '') && node.arguments[0]) {
				const variable = variableOf(node)

				if (variable) {
					survey.wrappers.push({ variable, wrapped: node.arguments[0] })
				}
			}
		}
	})

	return survey
}
