import { parseArgs } from 'node:util'
import { COMPILERS, type CompilerName } from '../compilers.ts'
import { UsageError } from '../errors.ts'

export const HELP = `Finds and fixes optional parameters, props and fields that every caller already passes.

Usage: unoptional [tsconfig.json …] [options]

Checks the current folder. Without a tsconfig, it reads every tsconfig.json in it.

  --fix                Make the findings required in your files, where that is safe
  --suppress           Accept all current findings, so that only new ones are reported
  --schemas            Also check optional properties of TypeBox, Zod and Valibot schemas
  --runExternalCode    Let content mappers from your dependencies run (needed for Vue)
  --compiler <name>    tsrs (default, fastest) or typescript
  --no-cache           Check everything again, instead of reusing the last run
  --json               Print the findings as JSON
  --help               Show this text

Exit codes: 0 nothing new to change, 1 something found, 2 the check could not run.`

const isCompiler = (name: string): name is CompilerName => COMPILERS.some(compiler => compiler === name)

const parse = (args: string[]) =>
	parseArgs({
		args,
		allowNegative: true,
		allowPositionals: true,
		options: {
			cache: { type: 'boolean', default: true },
			compiler: { type: 'string', default: 'tsrs' },
			fix: { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
			json: { type: 'boolean', default: false },
			runExternalCode: { type: 'boolean', default: false },
			schemas: { type: 'boolean', default: false },
			suppress: { type: 'boolean', default: false },
		},
	})

const parseOrExplain = (args: string[]) => {
	try {
		return parse(args)
	} catch (error) {
		throw new UsageError(error instanceof Error ? error.message : String(error))
	}
}

export const readArguments = (args: string[]) => {
	const { positionals: configs, values } = parseOrExplain(args)
	const { compiler, ...settings } = values

	if (!isCompiler(compiler)) {
		throw new UsageError(`Unknown compiler "${compiler}". Use typescript or tsrs.`)
	}

	return { ...settings, compiler, configs }
}
