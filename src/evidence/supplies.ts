import { isJsxAttributes, type Expression } from 'typescript/ast'
import type { Type } from 'typescript/sync'
import { addAll, listOf, relate } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import { keyOf, layersOf, nameOf, siteOf } from '../syntax.ts'
import { askedLiterals, isMarkup, type Asked } from './asked-literals.ts'
import type { Index } from './index-of-names.ts'
import type { Records } from './ledger.ts'
import { propertiesIn, spreadsOf, valuesOf, type Literal, type Property } from './literals.ts'
import type { Survey } from './survey.ts'

type Holder = { kind: 'type'; type: Type } | { kind: 'written' } | { kind: 'nobody' }
type Wanted = { name: string; candidates: string[] }
type Supply = Asked & Wanted & { values: Expression[]; holder: Holder }

const wantedByType = (project: Project, types: Type[], { candidates }: Index) => {
	const names = new Set([...candidates.values()].filter(({ kind }) => kind !== 'parameter').map(({ name }) => name))
	const unique = [...new Map(types.map(type => [type.id, type])).values()]

	project.types.loadProperties(unique)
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

const suppliesOf = (project: Project, asked: Asked[], index: Index): Supply[] => {
	const wanted = wantedByType(
		project,
		asked.map(({ type }) => type),
		index,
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

export const recordSupplies = (project: Project, surveys: Survey[], { index, ledger }: Records) => {
	const { marks, relations } = ledger
	const supplies = suppliesOf(project, askedLiterals(project, surveys), index)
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
