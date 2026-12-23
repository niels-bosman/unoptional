#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { findUnnecessaryOptionals, UsageError, type CompilerName } from './index.ts'
import { report } from './report.ts'

const HELP = `Finds and fixes optional parameters, props and fields that every caller already passes.

Usage: unoptional [tsconfig.json …] [options]

Checks the current folder. Without a tsconfig, it reads every tsconfig.json in it.

  --fix                Make the findings required in your files, where that is safe
  --schemas            Also check optional properties of TypeBox, Zod and Valibot schemas
  --runExternalCode    Let content mappers from your dependencies run (needed for Vue)
  --compiler <name>    typescript (default) or tsrs
  --json               Print the findings as JSON
  --help               Show this text

Exit codes: 0 nothing left to change, 1 something found, 2 the check could not run.`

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
			},
		})
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error))
	}
}

const run = async () => {
	const { positionals, values } = readArguments()
	const { compiler, fix, help, json, runExternalCode, schemas } = values

	if (help) {
		console.log(HELP)

		return 0
	}

	if (!isCompiler(compiler)) {
		throw new UsageError(`Unknown compiler "${compiler}". Use typescript or tsrs.`)
	}
	const findings = await findUnnecessaryOptionals({
		root: process.cwd(),
		compiler,
		fix,
		runExternalCode,
		schemas,
		...(positionals.length > 0 && { configs: positionals }),
	})

	console.log(json ? JSON.stringify(findings, null, 2) : report(findings))

	return findings.some(({ status }) => status !== 'fixed') ? 1 : 0
}

try {
	process.exitCode = await run()
} catch (error) {
	console.error(error instanceof UsageError ? error.message : error)
	process.exitCode = 2
}
