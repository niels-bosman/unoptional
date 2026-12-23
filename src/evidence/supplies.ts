import {
	isBinaryExpression,
	isCallExpression,
	isConditionalExpression,
	isJsxAttributes,
	isJsxSpreadAttribute,
	isNewExpression,
	isParenthesizedExpression,
	isSpreadAssignment,
	type Expression,
	type Node,
} from 'typescript/ast'
import type { Type } from 'typescript/sync'
import { addAll, listOf, relate } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import { calleeName, isHandwritten, isMadeByMapper, keyOf, layersOf, nameOf, siteOf } from '../syntax.ts'
import type { Ledger } from './ledger.ts'
import { propertiesIn, spreadsOf, valuesOf, type Literal, type Property } from './literals.ts'
import type { Survey } from './survey.ts'

type Holder = { kind: 'type'; type: Type } | { kind: 'written' } | { kind: 'nobody' }
type Wanted = { name: string; candidates: string[] }
type Asked = { literal: Literal; survey: Survey; type: Type }
type Supply = Asked & Wanted & { values: Expression[]; holder: Holder }

const isPartOfSpread = ({ parent }: Node): boolean =>
	isSpreadAssignment(parent) ||
	isJsxSpreadAttribute(parent) ||
	((isParenthesizedExpression(parent) || isBinaryExpression(parent) || isConditionalExpression(parent)) &&
		isPartOfSpread(parent))

const calleeOf = ({ parent }: Literal) =>
	isCallExpression(parent) || isNewExpression(parent) ? calleeName(parent.expression) : ''

const isMarkup = (literal: Literal) => isJsxAttributes(literal) || isMadeByMapper(calleeOf(literal))

const isSupplier = (literal: Literal, { file }: Survey) =>
	!isPartOfSpread(literal) &&
	calleeOf(literal) !== 'withDefaults' &&
	(isHandwritten(literal, file) || isMarkup(literal))

const askedLiterals = (project: Project, surveys: Survey[]): Asked[] => {
	const literals = surveys.flatMap(survey =>
		survey.literals.filter(literal => isSupplier(literal, survey)).map(literal => ({ literal, survey })),
	)

	return project
		.expectedTypesOf(literals, ({ literal }) => literal)
		.map(([found, expected]) => ({ ...found, type: project.types.withoutNullOrPromise(expected) }))
		.filter(({ type }) => !project.types.isPartial(type))
}

const wantedByType = (project: Project, types: Type[], { candidates }: Ledger) => {
	const names = new Set([...candidates.values()].filter(({ kind }) => kind !== 'parameter').map(({ name }) => name))
	const unique = [...new Map(types.map(type => [type.id, type])).values()]
	const properties = unique.flatMap(type =>
		project.types
			.propertyNamesOf(type)
			.filter(name => names.has(name))
			.map(name => ({ type, name })),
	)
	const wanted = project
		.propertiesOf(properties)
		.map(([{ name, type }, property]) => ({
			type: type.id,
			name,
			candidates: project
				.definitionsOfSymbol(property)
				.map(({ key }) => key)
				.filter(key => candidates.has(key)),
		}))
		.filter(found => found.candidates.length > 0)

	return Map.groupBy(wanted, ({ type }) => type)
}

const typesOfHolders = (project: Project, literals: Literal[]) => {
	const nodes = literals.flatMap((literal): Expression[] =>
		isJsxAttributes(literal) ? propertiesIn(literal).flatMap(spreadsOf) : [literal],
	)

	return new Map(project.typesOf(nodes, node => node))
}

const createHolderOf = (project: Project, literals: Literal[]) => {
	const { isAny, propertyNamesOf } = project.types
	const types = typesOfHolders(project, literals)
	const holders = (nodes: Expression[]): Holder[] =>
		nodes.flatMap(node => listOf(types.get(node))).map(type => ({ kind: 'type', type }))

	return (literal: Literal, name: string, written: Property[]): Holder => {
		if (!isJsxAttributes(literal)) {
			return holders([literal])[0] ?? { kind: 'nobody' }
		}
		const properties = propertiesIn(literal)
		const afterWritten = written.map(property => properties.indexOf(property) + 1)
		const overriding = holders(properties.slice(...afterWritten).flatMap(spreadsOf)).findLast(
			holder => holder.kind === 'type' && (isAny(holder.type) || propertyNamesOf(holder.type).includes(name)),
		)

		return overriding ?? { kind: written.length > 0 ? 'written' : 'nobody' }
	}
}

const suppliesOf = (project: Project, asked: Asked[], ledger: Ledger): Supply[] => {
	const wanted = wantedByType(
		project,
		asked.map(({ type }) => type),
		ledger,
	)
	const relevant = asked.filter(({ type }) => wanted.has(type.id))
	const holderOf = createHolderOf(
		project,
		relevant.map(({ literal }) => literal),
	)

	return relevant.flatMap(found =>
		(wanted.get(found.type.id) ?? [])
			.map(({ candidates, name }) => {
				const written = listOf(propertiesIn(found.literal).findLast(property => nameOf(property) === name))
				const ownKeys = new Set(written.map(keyOf))

				return {
					...found,
					name,
					candidates: candidates.filter(key => !ownKeys.has(key)),
					values: written.flatMap(valuesOf),
					holder: holderOf(found.literal, name, written),
				}
			})
			.filter(({ candidates }) => candidates.length > 0),
	)
}

const surelyPresent = (project: Project, supplies: Supply[]) => {
	const { isPresent } = project.types
	const held = supplies.flatMap(supply =>
		supply.holder.kind === 'type' ? [{ supply, name: supply.name, type: supply.holder.type }] : [],
	)
	const required = project.propertiesOf(held).filter(([, property]) => !project.isOptional(property))
	const heldPresent = project
		.typesOfSymbols(required, ([, property]) => property)
		.filter(([, type]) => isPresent(type))
		.map(([[{ supply }]]) => supply)
	const layers = supplies.flatMap(supply => supply.values.flatMap(layersOf).map(node => ({ node, supply })))
	const possiblyAbsent = new Set(
		project
			.typesOf(layers, ({ node }) => node)
			.filter(([, type]) => !isPresent(type))
			.map(([{ supply }]) => supply),
	)

	return new Set(
		[...supplies.filter(({ holder }) => holder.kind === 'written'), ...heldPresent].filter(
			supply => !possiblyAbsent.has(supply),
		),
	)
}

export const recordSupplies = (project: Project, surveys: Survey[], ledger: Ledger) => {
	const { marks, relations } = ledger
	const supplies = suppliesOf(project, askedLiterals(project, surveys), ledger)
	const present = surelyPresent(project, supplies)
	const suppliedInProduction = supplies.filter(supply => present.has(supply) && !supply.survey.isTest)

	addAll(
		marks.omittedCandidates,
		supplies.filter(supply => !present.has(supply)).flatMap(({ candidates }) => candidates),
	)

	for (const { candidates, literal, survey, values } of suppliedInProduction) {
		const site = siteOf(values[0] ?? literal, survey.file)

		for (const candidate of candidates) {
			relate(relations.suppliersByCandidate, candidate, site)

			if (isMarkup(literal)) {
				relate(relations.markupSuppliersByCandidate, candidate, site)
			}
		}
	}
}
