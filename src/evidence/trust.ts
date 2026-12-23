import { isExportSpecifier, SyntaxKind, type Expression, type Node } from 'typescript/ast'
import type { Type } from 'typescript/sync'
import { addAll, relate } from '../collections.ts'
import type { Definition, Project } from '../compiler/index.ts'
import {
	hasModifier,
	isAmbient,
	isAnyLayerHandwritten,
	isHandwritten,
	keyOf,
	originalStart,
	wordsIn,
} from '../syntax.ts'
import type { Ledger, Records } from './ledger.ts'
import { propertiesIn, spreadsOf, type Literal } from './literals.ts'
import { placeOf } from './places.ts'
import { inProduction, type Name, type Survey } from './survey.ts'
import { isTypeDeclaration, typeOwnersOf } from './type-owners.ts'

const isUnverifiable = ({ file }: Survey) =>
	/\.[cm]?jsx?$/.test(file.fileName) || /^\s*(?:\/\/|\/\*)\s*@ts-nocheck/m.test(file.originalText)

const silencedLinesIn = ({ file }: Survey) =>
	[...file.originalText.matchAll(/(@ts-(?:ignore|expect-error)[^\n]*\n)[^\n]*/g)].map(
		({ 0: match, 1: directive = '', index }) => ({ start: index + directive.length, end: index + match.length }),
	)

const recordPlace = (type: string, mention: Node, { file }: Survey, { index, ledger }: Records) => {
	const { marks, relations } = ledger
	const place = placeOf(mention, { file, ownTypeNames: index.typeNames })

	if (place.kind === 'unchecked' || isAmbient(mention)) {
		marks.distrustedTypes.add(type)
	} else if (place.kind === 'argument') {
		relate(relations.receiversByArrivingType, type, place.receiver)
	}
}

const isImportName = ({ kind }: Node) => kind === SyntaxKind.ImportSpecifier || kind === SyntaxKind.ImportClause

const isNameOf = (name: Name, declaration: Node) => 'name' in declaration && declaration.name === name

const recordMention = (name: Name, { key, node }: Definition, survey: Survey, records: Records) => {
	const { mentionsByType, namesByExportedType } = records.ledger.relations
	const isOwnName = isNameOf(name, node)
	const isExportedHere = node.getSourceFile() === survey.file && hasModifier(node, SyntaxKind.ExportKeyword)

	if (isExportSpecifier(name.parent) || (isOwnName && isExportedHere)) {
		relate(namesByExportedType, key, name.text)
	} else if (!isOwnName && !isImportName(name.parent)) {
		for (const owner of typeOwnersOf(name)) {
			relate(mentionsByType, owner, key)
		}
		recordPlace(key, name, survey, records)
	}
}

export const recordMentions = (project: Project, surveys: Survey[], records: Records) => {
	for (const { file } of surveys.filter(isUnverifiable)) {
		addAll(records.ledger.marks.namesUsedOutside, wordsIn(file.originalText))
	}
	const production = inProduction(surveys)
	const mentions = production.flatMap(survey =>
		[...survey.names]
			.filter(([text]) => records.index.typeNames.has(text))
			.flatMap(([, names]) => names)
			.filter(name => isHandwritten(name, survey.file))
			.map(name => ({ name, survey })),
	)

	for (const [{ name, survey }, definitions] of project.definitionsOf(mentions, mention => mention.name)) {
		for (const definition of definitions.filter(({ node }) => isTypeDeclaration(node))) {
			recordMention(name, definition, survey, records)
		}
	}

	for (const survey of production) {
		for (const literal of survey.typeLiterals.filter(node => isHandwritten(node, survey.file))) {
			recordPlace(keyOf(literal), literal, survey, records)
		}
	}
}

type IsSuspect = (type: Type) => boolean

const expectedSuspects = (project: Project, values: Expression[], isSuspect: IsSuspect) => {
	const expectations = project.expectedTypesOf(values, value => value)

	project.types.loadNeighbours(expectations.map(([, expected]) => expected))

	return expectations.filter(([, expected]) => isSuspect(expected))
}

const uncheckedTargets = (project: Project, surveys: Survey[], isSuspect: IsSuspect) => {
	const flows = surveys.flatMap(survey => survey.flows)
	const targets = expectedSuspects(project, flows, isSuspect)
	const actuals = project
		.typesOf(targets, ([value]) => value)
		.filter(([[, expected], actual]) => actual.id !== expected.id)

	project.types.loadContents(actuals.map(([, actual]) => actual))

	return actuals.filter(([, actual]) => project.types.isUnchecked(actual)).map(([[, expected]]) => expected)
}

const handwrittenSpreads = (literal: Literal, { file }: Survey) =>
	propertiesIn(literal)
		.flatMap(spreadsOf)
		.filter(spread => isAnyLayerHandwritten(spread, file))

const targetsOfUncheckedSpreads = (project: Project, surveys: Survey[], isSuspect: IsSuspect) => {
	const spreadsByLiteral = new Map<Expression, Expression[]>(
		surveys.flatMap(survey =>
			survey.literals
				.map(literal => [literal, handwrittenSpreads(literal, survey)] as const)
				.filter(([, spreads]) => spreads.length > 0),
		),
	)
	const spreads = expectedSuspects(project, [...spreadsByLiteral.keys()], isSuspect).flatMap(([literal, expected]) =>
		(spreadsByLiteral.get(literal) ?? []).map(spread => ({ spread, expected })),
	)
	const types = project.typesOf(spreads, ({ spread }) => spread)

	project.types.loadContents(types.map(([, type]) => type))

	return types.filter(([, type]) => project.types.isUnchecked(type)).map(([{ expected }]) => expected)
}

const silencedLiteralsIn = (survey: Survey) => {
	const lines = silencedLinesIn(survey)

	return lines.length === 0
		? []
		: survey.literals
				.filter(literal => isHandwritten(literal, survey.file))
				.filter(literal => {
					const start = originalStart(literal, survey.file)

					return lines.some(line => start < line.end && start + literal.getWidth() > line.start)
				})
}

export const recordUncheckedFlows = (
	project: Project,
	surveys: Survey[],
	{ marks }: Ledger,
	suspects: ReadonlySet<string>,
) => {
	const isSuspect = (type: Type) => project.ownTypesIn(type).some(key => suspects.has(key))
	const distrusted: Type[] = [
		...targetsOfUncheckedSpreads(project, surveys, isSuspect),
		...expectedSuspects(project, surveys.flatMap(silencedLiteralsIn), isSuspect).map(([, expected]) => expected),
		...uncheckedTargets(project, surveys, isSuspect),
	]

	for (const type of distrusted) {
		addAll(marks.distrustedTypes, project.ownTypesIn(type))
	}
}
