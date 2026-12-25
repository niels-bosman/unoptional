import { parseArgs } from 'node:util'
import { UsageError } from '../errors.ts'

export const HELP = `Finds and fixes optional parameters, props and fields that every caller already passes.

Usage: unoptional [file, folder or tsconfig.json …] [options]

Checks the current folder. Without a tsconfig, it reads every tsconfig.json in it.
Name files or folders to report and fix only those. It still looks for callers everywhere.

  --fix                Make the findings required in your files, where that is safe
  --suppress           Accept all current findings, so that only new ones are reported
  --schemas            Also check optional properties of TypeBox, Zod and Valibot schemas
  --json               Print the findings as JSON
  --no-cache           Check everything again, without the results of earlier runs
  --no-runExternalCode Do not run content mappers from your dependencies (needed for Vue)
  --help               Show this text

Exit codes: 0 nothing new to change, 1 something found, 2 the check could not run.`

const parse = (args: string[]) =>
	parseArgs({
		args,
		allowNegative: true,
		allowPositionals: true,
		options: {
			cache: { type: 'boolean', default: true },
			fix: { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
			json: { type: 'boolean', default: false },
			runExternalCode: { type: 'boolean', default: true },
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

const isConfig = (path: string) => /\.jsonc?$/.test(path)

export const readArguments = (args: string[]) => {
	const { positionals, values } = parseOrExplain(args)
	const configs = positionals.filter(isConfig)
	const paths = positionals.filter(path => !isConfig(path))

	if (values.suppress && paths.length > 0) {
		throw new UsageError('--suppress accepts all findings at once. Run it without files or folders.')
	}

	return { ...values, configs, paths }
}
