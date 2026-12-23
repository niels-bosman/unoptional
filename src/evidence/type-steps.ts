import {
	isExpressionWithTypeArguments,
	isHeritageClause,
	isImportTypeNode,
	isTypeAliasDeclaration,
	isInterfaceDeclaration,
	isTypeParameterDeclaration,
	isTypePredicateNode,
	isTypeReferenceNode,
	SyntaxKind,
	type ExpressionWithTypeArguments,
	type ImportTypeNode,
	type Node,
	type TypeReferenceNode,
	type HeritageClause,
} from 'typescript/ast'
import { isMadeByMapper } from '../syntax.ts'
import { componentKey } from './index-of-names.ts'
import { argumentOf, CHECKED, FURTHER_OUT, lastNameOf, OTHER, UNCHECKED, type Context, type Step } from './step.ts'

const GENERICS_THAT_ONLY_HOLD_VALUES = new Set(
	`Array ReadonlyArray Promise PromiseLike Awaited Map ReadonlyMap WeakMap Set ReadonlySet Record Partial Required
	Readonly Pick Omit Exclude Extract NonNullable Iterable Iterator IterableIterator AsyncIterable Generator
	AsyncGenerator NoInfer Parameters ReturnType
	Ref ShallowRef ComputedRef WritableComputedRef MaybeRef MaybeRefOrGetter PropType Reactive UnwrapRef
	FC FunctionComponent PropsWithChildren PropsWithoutRef PropsWithRef RefObject MutableRefObject Dispatch
	SetStateAction ComponentProps`.split(/\s+/),
)

type TypeReference = TypeReferenceNode | ImportTypeNode | ExpressionWithTypeArguments

const genericName = (node: TypeReference) => {
	if (isTypeReferenceNode(node)) {
		return lastNameOf(node.typeName)
	}

	return isExpressionWithTypeArguments(node) ? lastNameOf(node.expression) : ''
}

const stepOutOfReference = (parent: TypeReference, child: Node, { ownTypeNames }: Context): Step => {
	const name = genericName(parent)
	const isArgument = parent.typeArguments?.some(argument => argument === child) === true
	const isKnown = GENERICS_THAT_ONLY_HOLD_VALUES.has(name) || ownTypeNames.has(name)

	return isArgument && !isKnown ? UNCHECKED : FURTHER_OUT
}

const stepOutOfHeritage = (parent: HeritageClause): Step => {
	if (isInterfaceDeclaration(parent.parent)) {
		return FURTHER_OUT
	}

	return parent.token === SyntaxKind.ImplementsKeyword ? CHECKED : UNCHECKED
}

export const stepOutOfType = (parent: Node, child: Node, context: Context): Step => {
	if (isInterfaceDeclaration(parent) || isTypeAliasDeclaration(parent)) {
		return isMadeByMapper(parent.name.text) ? argumentOf(componentKey(context.file.fileName)) : CHECKED
	}

	if (isTypeReferenceNode(parent) || isImportTypeNode(parent) || isExpressionWithTypeArguments(parent)) {
		return stepOutOfReference(parent, child, context)
	}

	if (isHeritageClause(parent)) {
		return stepOutOfHeritage(parent)
	}

	if (isTypeParameterDeclaration(parent)) {
		return parent.defaultType === child ? UNCHECKED : FURTHER_OUT
	}

	return isTypePredicateNode(parent) ? UNCHECKED : OTHER
}
