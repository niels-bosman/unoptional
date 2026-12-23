import { isJsxAttributes, type Expression } from 'typescript/ast'
import { addAll, listOf, relate } from '../collections.ts'
import type { Project } from '../compiler/index.ts'
import { keyOf, nameOf, siteOf } from '../syntax.ts'
import type { Index } from './index-of-names.ts'
import type { Records } from './ledger.ts'
import { propertiesIn, spreadsOf, valuesOf } from './literals.ts'
import { isMarkup, suppliersIn, type Supplier } from './suppliers.ts'
import type { Survey } from './survey.ts'

type Supply = Supplier & {
	name: string
	candidates: string[]
	isWritten: boolean
	values: Expression[]
	laterSpreads: Expression[]
}

const supplyIn = (supplier: Supplier, name: string, candidates: string[]): Supply => {
	const properties = propertiesIn(supplier.literal)
	const written = listOf(properties.findLast(property => nameOf(property) === name))
	const ownKeys = new Set(written.map(keyOf))
	const afterWritten = written.map(property => properties.indexOf(property) + 1)

	return {
		...supplier,
		name,
		candidates: candidates.filter(key => !ownKeys.has(key)),
		isWritten: written.length > 0,
		values: written.flatMap(valuesOf),
		laterSpreads: properties.slice(...afterWritten).flatMap(spreadsOf),
	}
}

const suppliesIn = (project: Project, surveys: Survey[], { candidates }: Index): Supply[] => {
	const asked = [...candidates.values()].filter(({ kind }) => kind !== 'parameter')
	const names = new Set(asked.map(({ name }) => name))

	return project
		.expectedPropertiesOf(suppliersIn(surveys), ({ literal }) => literal, names)
		.flatMap(([supplier, properties]) =>
			properties.map(({ definitions, name }) =>
				supplyIn(
					supplier,
					name,
					definitions.filter(key => candidates.has(key)),
				),
			),
		)
		.filter(supply => supply.candidates.length > 0)
}

const surelyPresent = (project: Project, supplies: Supply[]) => {
	const [markup, objects] = [true, false].map(isJsx =>
		supplies.filter(({ literal }) => isJsxAttributes(literal) === isJsx),
	)
	const spreads = (markup ?? []).flatMap(supply =>
		supply.laterSpreads.map(holder => ({ supply, holder, name: supply.name })),
	)
	const overriding = new Map(project.mayHold(spreads).map(spread => [spread.supply, spread]))
	const held = project.surelyHold([
		...(objects ?? []).map(supply => ({ supply, holder: supply.literal, name: supply.name })),
		...overriding.values(),
	])
	const written = (markup ?? []).filter(supply => supply.isWritten && !overriding.has(supply))
	const possiblyAbsent = project.possiblyAbsent(supplies, ({ values }) => values)

	return new Set([...written, ...held.map(({ supply }) => supply)].filter(supply => !possiblyAbsent.has(supply)))
}

export const recordSupplies = (project: Project, surveys: Survey[], { index, ledger }: Records) => {
	const { marks, relations } = ledger
	const supplies = suppliesIn(project, surveys, index)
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
