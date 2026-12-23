import {
	isArrayLiteralExpression,
	isArrayTypeNode,
	isAsExpression,
	isCallExpression,
	isClassDeclaration,
	isClassExpression,
	isExportSpecifier,
	isExpressionWithTypeArguments,
	isHeritageClause,
	isIdentifier,
	isImportTypeNode,
	isInterfaceDeclaration,
	isNewExpression,
	isObjectLiteralExpression,
	isParameterDeclaration,
	isPropertyDeclaration,
	isQualifiedName,
	isSatisfiesExpression,
	isTypeAliasDeclaration,
	isTypeAssertion,
	isTypeNode,
	isTypeParameterDeclaration,
	isTypePredicateNode,
	isTypeReferenceNode,
	isVariableDeclaration,
	SyntaxKind,
	type Expression,
	type Node,
	type TypeNode,
} from 'typescript/ast'
import type { Type } from 'typescript/sync'
import { ownersOf } from '../candidates.ts'
import type { Project } from '../compiler.ts'
import {
	calleeName,
	isAmbient,
	isDecorated,
	isFunctionNode,
	isMapperName,
	isWritten,
	keyOf,
	originalStart,
	wordsIn,
} from '../syntax.ts'
import type { Survey } from '../survey.ts'
import { relate, type Ledger } from './ledger.ts'
import { isTypeDeclaration } from './declarations.ts'
import { spreadOf } from './supplies.ts'

/**
 * Generic types that hold a value without producing one: whatever comes out was put in by code that
 * TypeScript checked. Any other generic from a library may hand out values from anywhere.
 */
const containers = new Set(
	`Array ReadonlyArray Promise PromiseLike Awaited Map ReadonlyMap WeakMap Set ReadonlySet Record Partial Required
	Readonly Pick Omit Exclude Extract NonNullable Iterable Iterator IterableIterator AsyncIterable Generator
	AsyncGenerator NoInfer Parameters ReturnType
	Ref ShallowRef ComputedRef WritableComputedRef MaybeRef MaybeRefOrGetter PropType Reactive UnwrapRef
	FC FunctionComponent PropsWithChildren PropsWithoutRef PropsWithRef RefObject MutableRefObject Dispatch
	SetStateAction ComponentProps`.split(/\s+/),
)

/** Generic functions that keep what they are given. */
const keepers = new Set(
	`Array Map Set WeakMap Promise ref shallowRef computed reactive shallowReactive defineProps withDefaults
	defineEmits defineModel toRef useState useRef useMemo useCallback useReducer memo forwardRef`.split(/\s+/),
)

/** Where a mention of a type sits, and so where values of that type come from. */
type Place = 'checked' | 'unchecked' | { receiver: string }

const lastName = (node: Node) => (isQualifiedName(node) ? node.right.text : calleeName(node))

/** An assertion that adds no value: `[] as Item[]` or `null as Item | null`. */
const isEmptyAssertion = (value: Expression, type: TypeNode) =>
	(isArrayLiteralExpression(value) && value.elements.length === 0 && isArrayTypeNode(type)) ||
	(isObjectLiteralExpression(value) &&
		value.properties.length === 0 &&
		isTypeReferenceNode(type) &&
		lastName(type.typeName) === 'Record') ||
	value.kind === SyntaxKind.NullKeyword ||
	(isIdentifier(value) && value.text === 'undefined')

const placeOf = (mention: Node, survey: Survey, ledger: Ledger): Place => {
	let node = mention

	for (;;) {
		const { parent } = node

		if (isInterfaceDeclaration(parent) || isTypeAliasDeclaration(parent)) {
			return isMapperName(parent.name.text) ? { receiver: `component:${survey.file.fileName}` } : 'checked'
		}

		if (isTypeReferenceNode(parent) || isImportTypeNode(parent) || isExpressionWithTypeArguments(parent)) {
			const name = isTypeReferenceNode(parent)
				? lastName(parent.typeName)
				: isExpressionWithTypeArguments(parent)
					? lastName(parent.expression)
					: undefined
			const isArgument = parent.typeArguments?.some(argument => argument === node) === true

			if (isArgument && (name === undefined || !(containers.has(name) || ledger.typeNames.has(name)))) {
				return 'unchecked'
			}
		} else if (isHeritageClause(parent)) {
			if (isClassDeclaration(parent.parent) || isClassExpression(parent.parent)) {
				return parent.token === SyntaxKind.ImplementsKeyword ? 'checked' : 'unchecked'
			}
		} else if (isTypePredicateNode(parent)) {
			return 'unchecked'
		} else if (isTypeParameterDeclaration(parent)) {
			if (parent.defaultType === node) {
				return 'unchecked'
			}
		} else if (isParameterDeclaration(parent)) {
			if (isFunctionNode(parent.parent)) {
				return { receiver: keyOf(parent.parent) }
			}
		} else if (parent.kind === SyntaxKind.GetAccessor) {
			return 'checked'
		} else if (isFunctionNode(parent)) {
			return parent.body ? (isTypeParameterDeclaration(node) ? { receiver: keyOf(parent) } : 'checked') : 'unchecked'
		} else if (isVariableDeclaration(parent)) {
			const { initializer } = parent

			return initializer && isFunctionNode(initializer) ? { receiver: keyOf(initializer) } : 'checked'
		} else if (isPropertyDeclaration(parent)) {
			return isDecorated(parent) || parent.postfixToken?.kind === SyntaxKind.ExclamationToken ? 'unchecked' : 'checked'
		} else if (isAsExpression(parent) || isTypeAssertion(parent)) {
			return isEmptyAssertion(parent.expression, parent.type) ? 'checked' : 'unchecked'
		} else if (isSatisfiesExpression(parent)) {
			return 'checked'
		} else if (isCallExpression(parent) || isNewExpression(parent)) {
			const callee = calleeName(parent.expression) ?? ''
			const [first] = parent.arguments ?? []

			if (callee === 'defineProps') {
				return { receiver: `component:${survey.file.fileName}` }
			}

			if ((callee === 'forwardRef' || callee === 'memo') && first && isFunctionNode(first)) {
				return { receiver: keyOf(first) }
			}

			return keepers.has(callee) ? 'checked' : 'unchecked'
		} else if (!isTypeNode(parent) && !isTypeMember(parent) && !isNamePart(parent)) {
			return 'unchecked'
		}
		node = parent
	}
}

const isNamePart = (node: Node) => node.kind === SyntaxKind.QualifiedName || node.kind === SyntaxKind.NamedTupleMember
const isTypeMember = (node: Node) =>
	node.kind === SyntaxKind.PropertySignature ||
	node.kind === SyntaxKind.MethodSignature ||
	node.kind === SyntaxKind.IndexSignature ||
	node.kind === SyntaxKind.CallSignature ||
	node.kind === SyntaxKind.ConstructSignature

const isUnverifiable = (survey: Survey) =>
	/\.[cm]?jsx?$/.test(survey.file.fileName) || /^\s*(?:\/\/|\/\*)\s*@ts-nocheck/m.test(survey.file.originalText)

/** The offsets of lines that `@ts-ignore` or `@ts-expect-error` exempts from type checking. */
const silencedLines = ({ file }: Survey) =>
	[...file.originalText.matchAll(/@ts-(?:ignore|expect-error)[^\n]*\n([^\n]*)/g)].map(match => ({
		start: match.index + match[0].length - match[1]!.length,
		end: match.index + match[0].length,
	}))

/** Records where values of each type come from, and which types receive values nobody checked. */
export const recordTrust = (project: Project, surveys: Survey[], ledger: Ledger) => {
	for (const survey of surveys) {
		if (isUnverifiable(survey)) {
			for (const word of wordsIn(survey.file.originalText)) {
				ledger.outsideNames.add(word)
			}
		}
	}
	recordMentions(project, surveys, ledger)
	recordUncheckedFlows(project, surveys, ledger)
}

const recordMentions = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const settle = (type: string, mention: Node, survey: Survey) => {
		const place = isAmbient(mention) ? 'unchecked' : placeOf(mention, survey, ledger)

		if (place === 'unchecked') {
			ledger.distrusted.add(type)
		} else if (place !== 'checked') {
			relate(ledger.arrivals, type, place.receiver)
		}
	}
	const production = surveys.filter(survey => !survey.isTest)
	const mentions = production.flatMap(survey =>
		[...survey.names].flatMap(([text, names]) =>
			ledger.typeNames.has(text)
				? names.filter(name => originalStart(name, survey.file) !== undefined).map(name => ({ name, survey }))
				: [],
		),
	)

	project.definitionsOf(mentions.map(({ name }) => name)).forEach((definitions, index) => {
		const { name, survey } = mentions[index]!

		for (const { key, node } of definitions.filter(definition => isTypeDeclaration(definition.node))) {
			if ('name' in node && node.name === name) {
				if (node.getSourceFile() === survey.file && isExportedType(node)) {
					relate(ledger.exportedTypes, key, name.text)
				}
				continue
			}

			if (isExportSpecifier(name.parent)) {
				relate(ledger.exportedTypes, key, name.text)
			} else if (!isImportName(name.parent)) {
				for (const owner of ownersOf(name)) {
					relate(ledger.mentions, owner, key)
				}
				settle(key, name, survey)
			}
		}
	})

	for (const survey of production) {
		for (const literal of survey.typeLiterals) {
			if (originalStart(literal, survey.file) !== undefined) {
				settle(keyOf(literal), literal, survey)
			}
		}
	}
}

const isImportName = ({ kind }: Node) => kind === SyntaxKind.ImportSpecifier || kind === SyntaxKind.ImportClause
const isExportedType = (node: Node) =>
	'modifiers' in node &&
	Array.isArray(node.modifiers) &&
	node.modifiers.some((modifier: Node) => modifier.kind === SyntaxKind.ExportKeyword)

/** Finds values of type `any` that end up in a place with a declared type. */
const recordUncheckedFlows = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const production = surveys.filter(survey => !survey.isTest)
	const distrust = (type: Type | undefined) => {
		for (const own of type ? project.ownTypesIn(type) : []) {
			ledger.distrusted.add(own)
		}
	}
	const flows = production.flatMap(survey => survey.flows)
	const targets = project
		.expectedTypesOf(flows)
		.flatMap((type, at) => (type && project.ownTypesIn(type).length > 0 ? [{ type, value: flows[at]! }] : []))

	project.typesOf(targets.map(({ value }) => value)).forEach((type, index) => {
		const { type: wanted } = targets[index]!

		// With equal types nothing changes hands: any `any` in there was declared, not hidden.
		if (type.id !== wanted.id && project.types.isUnchecked(type)) {
			distrust(wanted)
		}
	})
	// `{ ...loose }` can hold or lack any property. JSX does not report that either.
	const spreads = production.flatMap(survey =>
		survey.literals.flatMap(literal =>
			[...literal.properties].flatMap(property => {
				const spread = spreadOf(property)

				return spread && isWritten(spread, survey.file) ? [{ literal, spread }] : []
			}),
		),
	)
	const loose = project
		.typesOf(spreads.map(({ spread }) => spread))
		.flatMap((type, index) => (project.types.isUnchecked(type) ? [spreads[index]!.literal] : []))
	const silenced = production.flatMap(survey => {
		const lines = silencedLines(survey)

		return lines.length === 0
			? []
			: survey.literals.filter(literal => {
					const start = originalStart(literal, survey.file)

					return start !== undefined && lines.some(line => start < line.end && start + literal.getWidth() > line.start)
				})
	})

	project.expectedTypesOf([...loose, ...silenced] as Expression[]).forEach(distrust)
}
