import {
	isArrayLiteralExpression,
	isCallExpression,
	isDecorator as isDecoratorNode,
	isExportAssignment,
	isExportSpecifier,
	isExpressionStatement,
	isImportClause,
	isImportSpecifier,
	isJsxClosingElement,
	isJsxOpeningElement,
	isJsxSelfClosingElement,
	isNewExpression,
	isNonNullExpression,
	isParenthesizedExpression,
	isPartOfTypeNode,
	isPropertyAccessExpression,
	isSpreadElement,
	isTypeQueryNode,
	SyntaxKind,
	type CallExpression,
	type Expression,
	type NewExpression,
	type Node,
} from 'typescript/ast'
import type { Candidate } from '../candidates.ts'
import type { Project } from '../compiler.ts'
import { ancestors, calleeName, isMapperName, keyOf, layersOf, originalStart } from '../syntax.ts'
import type { Name, Survey } from '../survey.ts'
import { addReceiver, receiversAmong } from './declarations.ts'
import { recordSupply, type Ledger, type Receiver } from './ledger.ts'

type Use =
	| { kind: 'mention' | 'export' | 'markup' | 'wrapped' }
	| { kind: 'call'; call: CallExpression | NewExpression }
	| { kind: 'value'; node: Expression }
type Argument = { candidate: Candidate; site: string; values: Expression[]; isWitness: boolean }

const mention: Use = { kind: 'mention' }

/** Content mappers wrap template expressions in helpers such as `__VLS_unwrap(format, …)`. */
const isMapperHelper = (node: Node) => isCallExpression(node) && isMapperName(calleeName(node.expression) ?? '')

const outermostOf = (name: Name): Node => {
	let node: Node = name

	for (;;) {
		const { parent } = node
		const isWrapped =
			isParenthesizedExpression(parent) ||
			isNonNullExpression(parent) ||
			(isPropertyAccessExpression(parent) && parent.name === node) ||
			(isMapperHelper(parent) && isCallExpression(parent) && parent.arguments[0] === node)

		if (!isWrapped) {
			return node
		}
		node = parent
	}
}

type Template = { start: number; end: number; text: string }

const templateOf = (survey: Survey): Template | undefined => {
	const { fileName, originalText } = survey.file

	if (!fileName.endsWith('.vue')) {
		return
	}
	const start = originalText.indexOf('<template')

	return start < 0 ? undefined : { start, end: originalText.lastIndexOf('</template'), text: originalText }
}

const useOf = (name: Name, start: number, template: Template | undefined): Use => {
	const { parent } = name

	if (isExportSpecifier(parent) || isExportAssignment(parent)) {
		return { kind: 'export' }
	}

	if (
		isImportSpecifier(parent) ||
		isImportClause(parent) ||
		isTypeQueryNode(parent) ||
		isJsxClosingElement(parent) ||
		isPartOfTypeNode(name) ||
		('name' in parent && parent.name === name && !isPropertyAccessExpression(parent))
	) {
		return parent.kind === SyntaxKind.ShorthandPropertyAssignment
			? { kind: 'value', node: name as Expression }
			: mention
	}

	if ((isJsxOpeningElement(parent) || isJsxSelfClosingElement(parent)) && parent.tagName === name) {
		return { kind: 'markup' }
	}

	if (template && start > template.start && start < template.end) {
		const before = template.text.slice(0, start)

		if (/<\/?$/.test(before)) {
			return before.endsWith('/') ? mention : { kind: 'markup' }
		}
	}
	const node = outermostOf(name)
	const outer = node.parent

	if (isArrayLiteralExpression(outer) && isExpressionStatement(outer.parent)) {
		// Content mappers add `[format,]` to mark a variable as used.
		return mention
	}

	if ((isCallExpression(outer) || isNewExpression(outer)) && outer.expression === node) {
		return { kind: 'call', call: outer }
	}

	if (isPropertyAccessExpression(outer) && outer.expression === node) {
		// `Shop.open()` reads a static member. `format.call(…)` hides the arguments of `format`.
		return /^(?:apply|bind|call)$/.test(outer.name.text) ? { kind: 'value', node: node as Expression } : mention
	}
	const isWrapper =
		isCallExpression(outer) &&
		outer.arguments[0] === node &&
		/^(?:memo|forwardRef)$/.test(calleeName(outer.expression) ?? '')

	return isWrapper ? { kind: 'wrapped' } : { kind: 'value', node: node as Expression }
}

/**
 * A template can use a function in ways the generated code does not make visible. When the text of
 * the template names the function more often than the uses found there, the rest is unknown.
 */
const hasHiddenTemplateUse = (survey: Survey, name: string, found: Set<number>) => {
	const template = templateOf(survey)

	if (!template) {
		return false
	}
	const text = template.text.slice(template.start, template.end)
	const pattern = new RegExp(String.raw`(?<![\w$/])${name.replaceAll('$', String.raw`\$`)}(?![\w$])`, 'g')

	return [...text.matchAll(pattern)].some(({ index }) => !found.has(template.start + index))
}

/** Records who uses each function, class and component, and what they pass to its optional parameters. */
export const recordCalls = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const optional = Map.groupBy(
		[...ledger.candidates.values()].filter(candidate => candidate.parameter),
		candidate => candidate.parameter!.function,
	)
	const uses = surveys.flatMap(survey => {
		const template = templateOf(survey)

		return [...survey.names].flatMap(([text, names]) =>
			ledger.names.has(text)
				? names.flatMap(name => {
						const start = originalStart(name, survey.file)

						if (start === undefined) {
							return []
						}
						const use = useOf(name, start, template)

						// Mentions matter only for finding out which uses in a template stay hidden.
						return use.kind === 'mention' && !template ? [] : [{ name, survey, start, use }]
					})
				: [],
		)
	})
	const definitions = project.definitionsOf(uses.map(({ name }) => name))
	const values: Array<{ receiver: Receiver; node: Expression }> = []
	const given: Argument[] = []
	const inTemplates = new Map<Survey, Map<Receiver, { name: string; starts: Set<number> }>>()

	uses.forEach(({ name, survey, start, use }, index) => {
		for (const receiver of receiversAmong(ledger, definitions[index]!)) {
			const known = inTemplates.get(survey) ?? new Map()

			known.set(receiver, { name: name.text, starts: (known.get(receiver)?.starts ?? new Set()).add(start) })
			inTemplates.set(survey, known)

			if (use.kind === 'mention') {
				continue
			}

			if (use.kind === 'export') {
				receiver.isExported = true
				continue
			}
			const candidates = optional.get(receiver.key) ?? []

			if (use.kind === 'call') {
				const { call } = use
				const isRecursive = [...ancestors(call)].some(parent => keyOf(parent) === receiver.key)
				const passed = call.arguments ?? []
				const site = `${survey.file.fileName}:${start}`
				const spread = passed.findIndex(isSpreadElement)

				if (!survey.isTest && !isRecursive) {
					receiver.uses.add(site)
				}

				for (const candidate of candidates) {
					const at = candidate.parameter!.index
					const value = spread >= 0 && spread <= at ? undefined : passed[at]

					if (value) {
						given.push({ candidate, site, values: layersOf(value), isWitness: !survey.isTest && !isRecursive })
					} else {
						recordSupply(ledger, candidate.key, 'missing', site)
					}
				}
				continue
			}

			if (survey.isTest) {
				continue
			}

			if (use.kind === 'value') {
				// TypeScript 7.1 crashes on questions about the signature that a decorator is called with.
				const isDecorator = isDecoratorNode(use.node.parent)

				receiver.isPassedAround = true
				receiver.isLeaked ||= receiver.isComponent || isDecorator

				if (!isDecorator) {
					values.push({ receiver, node: use.node })
				}
			} else if (use.kind === 'markup') {
				receiver.uses.add(`${survey.file.fileName}:${start}`)
				receiver.isPassedAround ||= !receiver.key.startsWith('component:')
			}
		}
	})

	for (const [survey, known] of inTemplates) {
		for (const [receiver, { name, starts }] of known) {
			if (!receiver.isComponent && hasHiddenTemplateUse(survey, name, starts)) {
				receiver.isPassedAround = true
			}
		}
	}

	for (const { file, callbacks } of surveys) {
		for (const { node, receiver } of callbacks) {
			if (originalStart(node, file) !== undefined) {
				const known = addReceiver(ledger, receiver)

				values.push({ receiver: known, node })
			}
		}
	}
	recordValues(project, values)
	recordArguments(project, given, ledger)
}

/** A function passed to a place that accepts anything can be called with anything. */
const recordValues = (project: Project, values: Array<{ receiver: Receiver; node: Expression }>) => {
	const { isGeneric, isUnchecked, signaturesOf } = project.types

	project.expectedTypesOf(values.map(({ node }) => node)).forEach((expected, index) => {
		const { receiver } = values[index]!

		if (expected !== undefined || receiver.name === undefined) {
			receiver.uses.add(keyOf(values[index]!.node))
		}

		if (!expected || isGeneric(expected)) {
			return
		}
		const signatures = signaturesOf(expected)
		const takesAnything =
			signatures.length === 0 ||
			signatures.some(signature =>
				signature.parameters.some((_, at) => isUnchecked(project.parameterType(signature, at))),
			)

		receiver.isLeaked ||= takesAnything
	})
}

const recordArguments = (project: Project, given: Argument[], ledger: Ledger) => {
	const values = given.flatMap(argument => argument.values.map(value => ({ argument, value })))
	const types = project.typesOf(values.map(({ value }) => value))
	const absent = new Set(
		values.flatMap(({ argument }, index) => (project.types.isPresent(types[index]!) ? [] : [argument])),
	)

	for (const argument of given) {
		const { candidate, isWitness, site } = argument

		recordSupply(ledger, candidate.key, absent.has(argument) ? 'missing' : isWitness ? 'given' : 'test', site)
	}
}
