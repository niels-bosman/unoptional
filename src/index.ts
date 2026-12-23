import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { Candidate } from './candidates.ts'
import { openCompiler, type CompilerName } from './compiler.ts'
import { openCrew, type Crew } from './crew.ts'
import { UsageError } from './errors.ts'
import type { Ledger } from './evidence/ledger.ts'
import { applyFixes } from './fix.ts'
import { plan } from './plan.ts'
import { suppress, type Suppressions } from './suppressions.ts'
import { wordsIn } from './syntax.ts'
import { decide } from './verdict.ts'
import { openWorkspace, type Workspace } from './workspace.ts'

export { UsageError, type CompilerName, type Suppressions }

export type Options = {
	/** The folder to check. Code outside it counts as unknown. */
	root: string
	/** Which `tsconfig.json` files to read. Defaults to every one in the folder. */
	configs?: string[]
	/** Also check optional properties of TypeBox, Zod and Valibot schemas. */
	schemas?: boolean
	/** Allow content mappers from your dependencies, such as the one for Vue, to run. */
	runExternalCode?: boolean
	compiler?: CompilerName
	/** Change the files: make everything required that needs no judgement. */
	fix?: boolean
	/** Findings that are accepted for now: they get the status `suppressed`, and are not fixed. */
	suppressions?: Suppressions
}

export type Finding = {
	kind: 'parameter' | 'prop' | 'field' | 'schema'
	name: string
	/** Relative to `root`. */
	file: string
	/** For something fixed, the place where it was. */
	line: number
	column: number
	/** How many places in production code supply the value. */
	callers: number
	/** What to change, for example "remove the `?`". */
	advice: string
	/** `fixable` with the `fix` option, `fixed` by it, `manual` when the change takes judgement, or `suppressed`. */
	status: 'fixable' | 'fixed' | 'manual' | 'suppressed'
}

const IGNORE = 'unoptional-ignore'

/** Finds optional parameters, props and fields that every caller already supplies, and can fix them. */
export const findUnnecessaryOptionals = async (options: Options): Promise<Finding[]> => {
	const fixed: Finding[] = []

	// One fix can reveal another. Every round makes something required, so this ends.
	for (;;) {
		const findings = await check(options)
		const now = findings.filter(({ status }) => status === 'fixed')

		if (now.length === 0) {
			return [...fixed, ...findings]
		}
		fixed.push(...now)
	}
}

const check = async (options: Options): Promise<Finding[]> => {
	const {
		compiler: name = 'typescript',
		fix = false,
		runExternalCode = false,
		schemas = false,
		suppressions = {},
	} = options
	const workspace = openWorkspace(options.root)
	const { root } = workspace
	const compiler = await openCompiler(name, { root, read: workspace.read, runExternalCode })
	const configs = options.configs?.map(config => resolve(root, config)) ?? workspace.configs

	const missing = configs.find(config => !existsSync(config))
	let crew: Crew | undefined

	try {
		if (missing !== undefined) {
			throw new UsageError(`${relative(root, missing)} does not exist.`)
		}
		const projects = compiler.expand(configs)

		if (projects.length === 0) {
			throw new UsageError(`No tsconfig.json with files found in ${root}.`)
		}
		crew = openCrew(plan(projects), compiler, workspace, { compiler: name, runExternalCode })
		const ledger = await crew.gather()

		recordOutsideNames(ledger, workspace)
		const decided = decide(ledger, workspace, { schemas }).filter(candidate => !isIgnored(candidate, workspace))
		const confirmed = await confirm(crew, decided, ledger)
		const findings = suppress(
			confirmed.map(candidate => describe(candidate, ledger, workspace)),
			suppressions,
		)

		if (!fix) {
			return findings
		}
		const rewritable = confirmed.filter((_, at) => findings[at]!.status === 'fixable')
		// What stays optional can break the rest, so the part that is written needs its own check.
		const fixed = rewritable.length === confirmed.length ? rewritable : await confirm(crew, rewritable, ledger)

		applyFixes(fixed, root)

		return findings.map((finding, at) => ({
			...finding,
			...(finding.status === 'fixable' && { status: fixed.includes(confirmed[at]!) ? 'fixed' : 'manual' }),
		}))
	} finally {
		crew?.close()
		compiler.close()
	}
}

/** Code that no project loads can use anything that it names. */
const recordOutsideNames = ({ loaded, outsideNames }: Ledger, { isTest, read, sources }: Workspace) => {
	for (const file of sources) {
		if (!loaded.has(file) && !isTest(file)) {
			for (const word of wordsIn(read(file))) {
				outsideNames.add(word)
			}
		}
	}
}

/** Drops candidates until TypeScript accepts all that are left as required, in every project. */
const confirm = async (crew: Crew, candidates: Candidate[], ledger: Ledger): Promise<Candidate[]> => {
	const breaking = await crew.findBreaking(candidates)
	const accepted = candidates.filter(({ key }) => !breaking.has(key))
	const rest = accepted.filter(candidate => !followsOptional(candidate, accepted, ledger))

	return rest.length === candidates.length ? rest : confirm(crew, rest, ledger)
}

/** A required parameter cannot follow one with a `?`. TypeScript never sees this for an edit it cannot try. */
const followsOptional = ({ edit, parameter }: Candidate, accepted: Candidate[], { candidates }: Ledger) =>
	!edit &&
	parameter !== undefined &&
	[...candidates.values()].some(
		other =>
			!other.hasDefault &&
			other.parameter?.function === parameter.function &&
			other.parameter.index < parameter.index &&
			!accepted.includes(other),
	)

const isIgnored = ({ file, start }: Candidate, { read }: Workspace) => {
	const text = read(file)
	const lineStart = text.lastIndexOf('\n', start - 1) + 1
	const previousStart = text.lastIndexOf('\n', lineStart - 2) + 1
	const lineEnd = text.indexOf('\n', start)

	return text.slice(previousStart, lineEnd < 0 ? undefined : lineEnd).includes(IGNORE)
}

const describe = (candidate: Candidate, ledger: Ledger, { read, root }: Workspace): Finding => {
	const { file, fix, key, kind, name, start } = candidate
	const before = read(file).slice(0, start).split('\n')
	const { given, inMarkup } = ledger.supplies.get(key)!

	return {
		kind: kind !== 'property' ? kind : inMarkup.size === given.size ? 'prop' : 'field',
		name,
		file: relative(root, file),
		line: before.length,
		column: before.at(-1)!.length + 1,
		callers: given.size,
		advice: fix.advice,
		status: fix.rewrite ? 'fixable' : 'manual',
	}
}
