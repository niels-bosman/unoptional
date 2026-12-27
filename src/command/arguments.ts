import { parseArgs } from 'node:util'
import { UsageError } from '../errors.ts'

export const HELP = `Finds and fixes optional parameters, props and fields that every caller already passes.

Usage: unoptional [options] [file, folder or tsconfig.json …]

Checks every tsconfig.json in the current folder, or only the ones that you name.
Name files or folders to report and fix only those. It still looks for callers everywhere.
If you name a tsconfig.json, --suppress only adds to what was accepted before.

Options:
  --fix                 Make the findings required in your files, and remove the checks this makes useless
  --suppress            Accept all current findings, so that only new ones are reported
  --prune-suppressions  Stop accepting findings that are gone. Only for the whole project
  --schemas             Also check optional properties of TypeBox, Zod and Valibot schemas
  --tests               Also warn about optionals that only tests need
  --json                Print the result as JSON
  --no-cache            Check everything again, without the results of earlier runs
  -v, --version         Print the version
  -h, --help            Print this text

Examples:
  unoptional                               Check the whole project
  unoptional --fix                         Fix what is safe to fix
  unoptional src/billing --fix             Fix one folder
  unoptional src/billing --fix --suppress  Also fix what was accepted there, and accept the rest

To keep a value optional, put \`// unoptional-ignore\` on the line above it.

Exit codes: 0 nothing new to change, 1 something found, 2 the check could not run.`

const OPTIONS =
	'Use --fix, --suppress, --prune-suppressions, --schemas, --tests, --json, --no-cache, --version or --help.'

const parse = (args: string[]) =>
	parseArgs({
		args,
		allowPositionals: true,
		options: {
			fix: { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
			json: { type: 'boolean', default: false },
			'no-cache': { type: 'boolean', default: false },
			'prune-suppressions': { type: 'boolean', default: false },
			runExternalCode: { type: 'boolean' },
			schemas: { type: 'boolean', default: false },
			suppress: { type: 'boolean', default: false },
			tests: { type: 'boolean', default: false },
			version: { type: 'boolean', short: 'v', default: false },
		},
	})

const parseOrExplain = (args: string[]) => {
	try {
		return parse(args)
	} catch (error) {
		const [problem = ''] = String(error instanceof Error ? error.message : error).split('. ')

		throw new UsageError(`${problem}. ${OPTIONS}`)
	}
}

const isConfig = (path: string) => /\.jsonc?$/.test(path)

export const readArguments = (args: string[]) => {
	const { positionals, values } = parseOrExplain(args)
	const configs = positionals.filter(isConfig)
	const paths = positionals.filter(path => !isConfig(path))

	const prune = values['prune-suppressions']

	if (prune && positionals.length > 0) {
		throw new UsageError(
			'--prune-suppressions looks at all accepted findings. Run it without files, folders or a tsconfig.json.',
		)
	}

	return { ...values, cache: !values['no-cache'], configs, paths, prune }
}
