import {
	isArrayLiteralExpression,
	isArrayTypeNode,
	isAsExpression,
	isCallExpression,
	isGetAccessorDeclaration,
	isIdentifier,
	isNewExpression,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isPropertyDeclaration,
	isSatisfiesExpression,
	isTypeAssertion,
	isTypeNode,
	isTypeParameterDeclaration,
	isTypeReferenceNode,
	isVariableDeclaration,
	SyntaxKind,
	type CallExpression,
	type Expression,
	type NewExpression,
	type Node,
	type PropertyDeclaration,
	type TypeNode,
} from 'typescript/ast'
import { calleeName, isDecorated, isFunctionNode, keyOf, type FunctionNode } from '../syntax.ts'
import { componentKey } from './index-of-names.ts'
import {
	argumentOf,
	CHECKED,
	FURTHER_OUT,
	lastNameOf,
	OTHER,
	UNCHECKED,
	type Context,
	type Place,
	type Step,
} from './step.ts'
import { stepOutOfType } from './type-steps.ts'

const FUNCTIONS_THAT_KEEP_WHAT_THEY_GET = new Set(
	`Array Map Set WeakMap Promise ref shallowRef computed reactive shallowReactive defineProps withDefaults
	defineEmits defineModel toRef useState useRef useMemo useCallback useReducer memo forwardRef`.split(/\s+/),
)

const isEmptyValue = (value: Expression, type: TypeNode) => {
	const isEmptyList = isArrayLiteralExpression(value) && value.elements.length === 0 && isArrayTypeNode(type)
	const isEmptyRecord =
		isObjectLiteralExpression(value) &&
		value.properties.length === 0 &&
		isTypeReferenceNode(type) &&
		lastNameOf(type.typeName) === 'Record'

	return (
		isEmptyList ||
		isEmptyRecord ||
		value.kind === SyntaxKind.NullKeyword ||
		(isIdentifier(value) && value.text === 'undefined')
	)
}

const stepOutOfFunction = (fn: FunctionNode, child: Node): Step => {
	if (!fn.body) {
		return UNCHECKED
	}

	return isTypeParameterDeclaration(child) ? argumentOf(keyOf(fn)) : CHECKED
}

const stepOutOfProperty = (property: PropertyDeclaration): Step =>
	isDecorated(property) || property.postfixToken?.kind === SyntaxKind.ExclamationToken ? UNCHECKED : CHECKED

const stepOutOfDeclaration = (parent: Node, child: Node): Step => {
	if (isParameterDeclaration(parent)) {
		return isFunctionNode(parent.parent) ? argumentOf(keyOf(parent.parent)) : FURTHER_OUT
	}

	if (isFunctionNode(parent)) {
		return stepOutOfFunction(parent, child)
	}

	if (isVariableDeclaration(parent)) {
		const { initializer } = parent

		return initializer && isFunctionNode(initializer) ? argumentOf(keyOf(initializer)) : CHECKED
	}

	if (isPropertyDeclaration(parent)) {
		return stepOutOfProperty(parent)
	}

	return isGetAccessorDeclaration(parent) ? CHECKED : OTHER
}

const stepOutOfCall = (call: CallExpression | NewExpression, { file }: Context): Step => {
	const callee = calleeName(call.expression)
	const [first] = call.arguments ?? []

	if (callee === 'defineProps') {
		return argumentOf(componentKey(file.fileName))
	}

	if ((callee === 'forwardRef' || callee === 'memo') && first && isFunctionNode(first)) {
		return argumentOf(keyOf(first))
	}

	return FUNCTIONS_THAT_KEEP_WHAT_THEY_GET.has(callee) ? CHECKED : UNCHECKED
}

const stepOutOfExpression = (parent: Node, context: Context): Step => {
	if (isAsExpression(parent) || isTypeAssertion(parent)) {
		return isEmptyValue(parent.expression, parent.type) ? CHECKED : UNCHECKED
	}

	if (isCallExpression(parent) || isNewExpression(parent)) {
		return stepOutOfCall(parent, context)
	}

	return isSatisfiesExpression(parent) ? CHECKED : OTHER
}

const PARTS_OF_TYPES = new Set([
	SyntaxKind.QualifiedName,
	SyntaxKind.NamedTupleMember,
	SyntaxKind.PropertySignature,
	SyntaxKind.MethodSignature,
	SyntaxKind.IndexSignature,
	SyntaxKind.CallSignature,
	SyntaxKind.ConstructSignature,
])

const stepOutOfRest = (parent: Node): Step =>
	isTypeNode(parent) || PARTS_OF_TYPES.has(parent.kind) ? FURTHER_OUT : UNCHECKED

export const placeOf = (mention: Node, context: Context): Place => {
	const { parent } = mention
	const steps = [
		stepOutOfType(parent, mention, context),
		stepOutOfDeclaration(parent, mention),
		stepOutOfExpression(parent, context),
	]
	const step = steps.find(({ kind }) => kind !== 'other') ?? stepOutOfRest(parent)

	return step.kind === 'checked' || step.kind === 'unchecked' || step.kind === 'argument'
		? step
		: placeOf(parent, context)
}
