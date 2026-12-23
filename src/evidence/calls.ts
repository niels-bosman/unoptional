import {
	isDecorator,
	isExpression,
	isSpreadElement,
	type CallExpression,
	type Expression,
	type NewExpression,
} from 'typescript/ast'
import { listOf, relate } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import { ancestorsOf, isHandwritten, keyOf, layersOf } from '../syntax.ts'
import type { ParameterCandidate } from './candidates.ts'
import { componentKey, receiversOf, targetOf, type Index, type Receiver } from './index-of-names.ts'
import type { Ledger, Records } from './ledger.ts'
import { inProduction, type Survey } from './survey.ts'
import { countsEveryMention, hasTemplate } from './templates.ts'
import { usesIn, type Found } from './found-uses.ts'

type Reached = Found & { receiver: Receiver }
type Value = { receiver: Receiver; node: Expression }
type Argument = { candidate: ParameterCandidate; site: string; value: Expression; isEvidence: boolean }

const siteOfUse = ({ start, survey }: Found) => `${survey.file.fileName}:${start}`

const parametersByReceiver = ({ candidates }: Index) =>
	Map.groupBy(
		[...candidates.values()].filter(candidate => candidate.kind === 'parameter'),
		({ receiver }) => receiver,
	)

const passedAt = (call: CallExpression | NewExpression, index: number) => {
	const passed = [...(call.arguments ?? [])]
	const spread = passed.findIndex(isSpreadElement)

	return spread >= 0 && spread <= index ? [] : listOf(passed[index])
}

const recordCall = (
	{ receiver, ...found }: Reached,
	call: CallExpression | NewExpression,
	candidates: ParameterCandidate[],
	ledger: Ledger,
): Argument[] => {
	const site = siteOfUse(found)
	const isRecursive = ancestorsOf(call).some(parent => keyOf(parent) === receiver.key)
	const isEvidence = !found.survey.isTest && !isRecursive

	if (isEvidence) {
		relate(ledger.relations.usesByReceiver, receiver.key, site)
	}

	return candidates.flatMap(candidate => {
		const values = passedAt(call, candidate.index)

		if (values.length === 0) {
			ledger.marks.omittedCandidates.add(candidate.key)
		}

		return values.map(value => ({ candidate, site, value, isEvidence }))
	})
}

const recordMarkup = ({ receiver, ...found }: Reached, { marks, relations }: Ledger) => {
	relate(relations.usesByReceiver, receiver.key, siteOfUse(found))

	if (receiver.key !== componentKey(receiver.file)) {
		marks.passedAroundReceivers.add(receiver.key)
	}
}

const recordValue = (receiver: Receiver, node: Expression, { marks }: Ledger): Value[] => {
	const crashesTheCompiler = isDecorator(node.parent)

	marks.passedAroundReceivers.add(receiver.key)

	if (receiver.isComponent || crashesTheCompiler) {
		marks.leakedReceivers.add(receiver.key)
	}

	return crashesTheCompiler ? [] : [{ receiver, node }]
}

const recordHiddenTemplateUses = (reached: Reached[], ledger: Ledger) => {
	const inTemplates = reached.filter(({ receiver, template }) => hasTemplate(template) && !receiver.isComponent)

	for (const inFile of Map.groupBy(inTemplates, ({ survey }) => survey).values()) {
		for (const [key, uses] of Map.groupBy(inFile, ({ receiver }) => receiver.key)) {
			const starts = new Set(uses.map(({ start }) => start))

			if (!uses.every(({ name, template }) => countsEveryMention(template, name.text, starts))) {
				ledger.marks.passedAroundReceivers.add(key)
			}
		}
	}
}

const recordCallbacks = (surveys: Survey[], { index, ledger }: Records): Value[] =>
	surveys.flatMap(({ callbacks, file }) =>
		callbacks
			.filter(({ declared, node }) => index.receivers.has(declared.receiver.key) && isHandwritten(node, file))
			.flatMap(({ declared, node }) => {
				const { receiver } = declared

				if (receiver.name === '') {
					relate(ledger.relations.usesByReceiver, receiver.key, keyOf(node))
				}

				return isExpression(node) ? [{ receiver, node }] : []
			}),
	)

const recordExpectations = (project: Project, values: Value[], { marks, relations }: Ledger) => {
	const { isGeneric, isUnchecked, signaturesOf } = project.types

	for (const [{ node, receiver }, expected] of project.expectedTypesOf(values, value => value.node)) {
		const signatures = signaturesOf(expected)
		const takesAnything =
			signatures.length === 0 || signatures.some(signature => project.parameterTypesOf(signature).some(isUnchecked))

		relate(relations.usesByReceiver, receiver.key, keyOf(node))

		if (!isGeneric(expected) && takesAnything) {
			marks.leakedReceivers.add(receiver.key)
		}
	}
}

const recordArguments = (project: Project, given: Argument[], { marks, relations }: Ledger) => {
	const layers = given.flatMap(argument => layersOf(argument.value).map(node => ({ argument, node })))
	const possiblyAbsent = new Set(
		project
			.typesOf(layers, ({ node }) => node)
			.filter(([, type]) => !project.types.isPresent(type))
			.map(([{ argument }]) => argument),
	)

	for (const argument of given) {
		const { candidate, isEvidence, site } = argument

		if (possiblyAbsent.has(argument)) {
			marks.omittedCandidates.add(candidate.key)
		} else if (isEvidence) {
			relate(relations.suppliersByCandidate, candidate.key, site)
		}
	}
}

export const recordCalls = (project: Project, surveys: Survey[], { index, ledger }: Records) => {
	const parameters = parametersByReceiver(index)
	const found = surveys.flatMap(survey => usesIn(survey, index))
	const reached = project
		.definitionsOf(found, ({ name }) => name)
		.flatMap(([use, definitions]) =>
			receiversOf(index, definitions.map(targetOf)).map(receiver => ({ ...use, receiver })),
		)
	const given: Argument[] = []
	const values: Value[] = []

	for (const reach of reached) {
		const { receiver, survey, use } = reach

		if (use.kind === 'export') {
			ledger.marks.exportedReceivers.add(receiver.key)
		} else if (use.kind === 'call') {
			given.push(...recordCall(reach, use.call, parameters.get(receiver.key) ?? [], ledger))
		} else if (use.kind === 'markup' && !survey.isTest) {
			recordMarkup(reach, ledger)
		} else if (use.kind === 'value' && !survey.isTest) {
			values.push(...recordValue(receiver, use.node, ledger))
		}
	}
	recordHiddenTemplateUses(reached, ledger)
	recordExpectations(project, [...values, ...recordCallbacks(inProduction(surveys), { index, ledger })], ledger)
	recordArguments(project, given, ledger)
}
