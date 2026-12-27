import type { ConfigProblem, Report, UncheckedPackage } from '../checker.ts'
import { count, inform, warn } from './style.ts'

const SHOWN = 3

const listOf = (names: string[]) => new Intl.ListFormat('en-GB').format(names)

const reportPackages = (packages: UncheckedPackage[]) => {
	const names = listOf(packages.slice(0, SHOWN).map(({ manifest, name }) => `\`${name === '' ? manifest : name}\``))
	const fields = [...new Set(packages.flatMap(({ publishFields }) => publishFields))].map(field => `"${field}"`)
	const which = packages.length > SHOWN ? `${packages.length} packages, such as ${names},` : names
	const manifest = packages.length === 1 ? 'package.json' : 'their package.json'
	const advice =
		fields.length === 0
			? `put "private": true in ${manifest}`
			: `${manifest} needs "private": true and no ${fields.join(' or ')}`

	return inform(`Exports of ${which} were not checked, because others may import them. If nobody does, ${advice}.`)
}

const reportConfigs = (problems: ConfigProblem[]) => [
	warn(`TypeScript could not fully read ${count(problems.length, 'config')}`),
	'  The check went on without the rest, so a finding can be missing or wrong.',
	...problems.slice(0, SHOWN).map(({ config, problem }) => `  ${config}: ${problem}`),
	...(problems.length > SHOWN ? [`  And ${problems.length - SHOWN} more. Run with --json to see all.`] : []),
]

export const reportSkipped = ({ configProblems, uncheckedPackages }: Report) => [
	...(configProblems.length > 0 ? reportConfigs(configProblems) : []),
	...(uncheckedPackages.length > 0 ? [reportPackages(uncheckedPackages)] : []),
]
