import { isExportSpecifier, SyntaxKind, type Node } from 'typescript/ast'
import { addAll, relate } from '../collections.ts'
import type { Definition, Project } from '../compiler/index.ts'
import { isJavaScript } from '../file-names.ts'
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
import { propertiesIn, spreadsOf } from './literals.ts'
import { placeOf } from './places.ts'
import { inProduction, type Name, type Survey } from './survey.ts'
import { isTypeDeclaration, typeOwnersOf } from './type-owners.ts'

const isUnverifiable = ({ file }: Survey) =>
	isJavaScript(file.fileName) || /^\s*(?:\/\/|\/\*)\s*@ts-nocheck/m.test(file.originalText)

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

const flowsIn = (survey: Survey) => [
	...survey.flows.map(value => ({ value, target: value })),
	...survey.literals.flatMap(literal =>
		propertiesIn(literal)
			.flatMap(spreadsOf)
			.filter(spread => isAnyLayerHandwritten(spread, survey.file))
			.map(value => ({ value, target: literal })),
	),
]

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
	addAll(marks.distrustedTypes, project.typesExpectedAt(surveys.flatMap(silencedLiteralsIn), suspects))
	addAll(marks.distrustedTypes, project.typesFilledUnchecked(surveys.flatMap(flowsIn), suspects))
}
