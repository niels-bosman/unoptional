#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { findUnnecessaryOptionals, UsageError, type CompilerName } from './index.ts'
import { report } from './report.ts'
import { countSuppressions, readSuppressions, writeSuppressions } from './suppressions.ts'

const HELP = `Finds and fixes optional parameters, props and fields that every caller already passes.

Usage: unoptional [tsconfig.json …] [options]

Checks the current folder. Without a tsconfig, it reads every tsconfig.json in it.

  --fix                Make the findings required in your files, where that is safe
  --suppress           Accept all current findings, so that only new ones are reported
  --schemas            Also check optional properties of TypeBox, Zod and Valibot schemas
  --runExternalCode    Let content mappers from your dependencies run (needed for Vue)
  --compiler <name>    typescript (default) or tsrs
  --json               Print the findings as JSON
  --help               Show this text

Exit codes: 0 nothing new to change, 1 something found, 2 the check could not run.`

const isCompiler = (name: string): name is CompilerName => name === 'typescript' || name === 'tsrs'

const readArguments = () => {
	try {
		return parseArgs({
			allowPositionals: true,
			options: {
				compiler: { type: 'string', default: 'typescript' },
				fix: { type: 'boolean', default: false },
				help: { type: 'boolean', short: 'h', default: false },
				json: { type: 'boolean', default: false },
				runExternalCode: { type: 'boolean', default: false },
				schemas: { type: 'boolean', default: false },
				suppress: { type: 'boolean', default: false },
			},
		})
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error))
	}
}

const run = async () => {
	const { positionals, values } = readArguments()
	const { compiler, fix, help, json, runExternalCode, schemas, suppress } = values

	if (help) {
		console.log(HELP)

		return 0
	}

	if (!isCompiler(compiler)) {
		throw new UsageError(`Unknown compiler "${compiler}". Use typescript or tsrs.`)
	}
	const root = process.cwd()
	const suppressions = suppress ? {} : readSuppressions(root)
	const findings = await findUnnecessaryOptionals({
		root,
		compiler,
		fix,
		runExternalCode,
		schemas,
		suppressions,
		...(positionals.length > 0 && { configs: positionals }),
	})

	const visible = findings.filter(({ status }) => status !== 'suppressed')
	const left = visible.filter(({ status }) => status !== 'fixed')

	if (suppress) {
		writeSuppressions(root, left)
	}
	const suppressed = suppress ? left.length : findings.length - visible.length
	const shown = suppress ? visible.filter(({ status }) => status === 'fixed') : visible

	console.log(
		json
			? JSON.stringify(shown, null, 2)
			: report(shown, { suppressed, unused: suppress ? 0 : countSuppressions(suppressions) - suppressed }),
	)

	return left.length > 0 && !suppress ? 1 : 0
}

try {
	process.exitCode = await run()
} catch (error) {
	console.error(error instanceof UsageError ? error.message : error)
	process.exitCode = 2
}
