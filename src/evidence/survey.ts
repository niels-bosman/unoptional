import {
	isCallExpression,
	isExportSpecifier,
	isIdentifier,
	isImportClause,
	isImportEqualsDeclaration,
	isImportSpecifier,
	isInterfaceDeclaration,
	isJsxAttributes,
	isMetaProperty,
	isNamespaceExport,
	isNamespaceImport,
	isObjectLiteralExpression,
	isPrivateIdentifier,
	isPropertyAccessExpression,
	isStringLiteral,
	isTypeAliasDeclaration,
	isTypeLiteralNode,
	SyntaxKind,
	type CallExpression,
	type Expression,
	type Identifier,
	type Node,
	type PrivateIdentifier,
	type SourceFile,
	type StringLiteral,
	type TypeLiteralNode,
	type VariableDeclaration,
} from 'typescript/ast'
import { listOf } from '../collections.ts'
import { calleeName, isAmbient, isFunctionNode, isHandwritten, walk, type FunctionNode } from '../syntax.ts'
import { specifiersIn } from './exposed-names.ts'
import { candidatesAt, type Candidate } from './candidates.ts'
import { flowsAt } from './flows.ts'
import type { Literal } from './literals.ts'
import { canBeEvidence, isComponentWrapper, receiverOf, variablesHolding, type DeclaredReceiver } from './receivers.ts'
import { isInNamedType } from './type-owners.ts'

export type Name = Identifier | PrivateIdentifier

export type Survey = {
	file: SourceFile
	isTest: boolean
	names: Map<string, Name[]>
	candidates: Candidate[]
	candidateNodes: Map<Node, string>
	loads: StringLiteral[]
	texts: Set<string>
	receivers: DeclaredReceiver[]
	callbacks: Array<{ node: FunctionNode; declared: DeclaredReceiver }>
	wrappers: Array<{ variable: VariableDeclaration; wrapped: Expression }>
	literals: Literal[]
	flows: Expression[]
	typeNames: string[]
	typeLiterals: TypeLiteralNode[]
	renames: Identifier[]
	specifiers: StringLiteral[]
	dynamicImports: CallExpression[]
}

const collectName = (name: Name, { names }: Survey) => {
	const known = names.get(name.text) ?? []

	known.push(name)
	names.set(name.text, known)
}

const collectText = (node: StringLiteral, { specifiers, texts }: Survey) => {
	texts.add(node.text)

	if ('moduleSpecifier' in node.parent && node.parent.moduleSpecifier === node) {
		specifiers.push(node)
	}
}

const collectFunction = (node: Node, { callbacks, file, isTest, receivers }: Survey) => {
	if (isTest || !isFunctionNode(node) || !canBeEvidence(node, file)) {
		return
	}
	const declared = receiverOf(node, file)

	if (declared.declarations.length > 0) {
		receivers.push(declared)
	} else {
		callbacks.push({ node, declared })
	}
}

const collectType = (node: Node, { typeLiterals, typeNames }: Survey) => {
	if (isInterfaceDeclaration(node) || isTypeAliasDeclaration(node)) {
		typeNames.push(node.name.text)
	} else if (isTypeLiteralNode(node) && !isInNamedType(node)) {
		typeLiterals.push(node)
	}
}

const collectRename = (node: Node, { renames }: Survey) => {
	if (isImportClause(node)) {
		renames.push(...listOf(node.name))
	} else if (
		isNamespaceImport(node) ||
		isNamespaceExport(node) ||
		isImportEqualsDeclaration(node) ||
		((isImportSpecifier(node) || isExportSpecifier(node)) && node.propertyName)
	) {
		renames.push(...[node.name].filter(isIdentifier))
	}
}

const isGlob = ({ expression: callee }: CallExpression) =>
	isPropertyAccessExpression(callee) &&
	((callee.name.text === 'glob' && isMetaProperty(callee.expression)) ||
		(callee.name.text === 'context' && calleeName(callee.expression) === 'require'))

const loadsModule = (call: CallExpression) =>
	call.expression.kind === SyntaxKind.ImportKeyword || calleeName(call.expression) === 'require' || isGlob(call)

const collectCall = (call: CallExpression, { dynamicImports, file, wrappers }: Survey) => {
	const [wrapped] = call.arguments

	if (loadsModule(call) && isHandwritten(call, file)) {
		dynamicImports.push(call)
	}

	if (wrapped && isComponentWrapper(call.expression)) {
		wrappers.push(...variablesHolding(call).map(variable => ({ variable, wrapped })))
	}
}

const collectOther = (node: Node, survey: Survey) => {
	const { candidateNodes, candidates, file, flows, isTest, literals, loads } = survey

	if (!isTest) {
		for (const candidate of candidatesAt(node, file).filter(() => !isAmbient(node))) {
			candidates.push(candidate)
			candidateNodes.set(node, candidate.key)
		}
	}
	flows.push(...flowsAt(node, file))
	loads.push(...specifiersIn(node))
	collectFunction(node, survey)
	collectType(node, survey)
	collectRename(node, survey)

	if (isObjectLiteralExpression(node) || isJsxAttributes(node)) {
		literals.push(node)
	} else if (isCallExpression(node)) {
		collectCall(node, survey)
	}
}

export const surveyFile = (file: SourceFile, isTest: boolean): Survey => {
	const survey: Survey = {
		file,
		isTest,
		names: new Map(),
		candidates: [],
		candidateNodes: new Map(),
		loads: [],
		texts: new Set(),
		receivers: [],
		callbacks: [],
		wrappers: [],
		literals: [],
		flows: [],
		typeNames: [],
		typeLiterals: [],
		renames: [],
		specifiers: [],
		dynamicImports: [],
	}

	walk(file, node => {
		if (isIdentifier(node) || isPrivateIdentifier(node)) {
			collectName(node, survey)
		} else if (isStringLiteral(node)) {
			collectText(node, survey)
		} else {
			collectOther(node, survey)
		}
	})

	return survey
}

export const inProduction = (surveys: Survey[]) => surveys.filter(({ isTest }) => !isTest)
