import { parseArgs } from 'node:util'
import { UsageError } from '../errors.ts'

export const HELP = `Finds and fixes optional parameters, props and fields that every caller already passes.

Usage: unoptional [options] [file, folder or tsconfig.json …]

Checks every tsconfig.json in the current folder, or only the ones that you name.
Name files or folders to report and fix only those. It still looks for callers everywhere.

Options:
  --fix          Make the findings required in your files, where that is safe
  --new          Report only what your branch adds, also when you did not commit it yet
  --new=<name>   The same, compared with another branch or commit than the main branch
  --suppress     Accept all current findings, so that only new ones are reported
  --schemas      Also check optional properties of TypeBox, Zod and Valibot schemas
  --tests        Also warn about optionals that only tests need
  --json         Print the result as JSON
  --no-cache     Check everything again, without the results of earlier runs
  -v, --version  Print the version
  -h, --help     Print this text

Examples:
  unoptional                    Check the whole project
  unoptional --new              Check only what your branch adds
  unoptional --fix              Fix what is safe to fix
  unoptional src/billing --fix  Fix one folder

To keep a value optional, put \`// unoptional-ignore\` on the line above it.

Exit codes: 0 nothing new to change, 1 something found, 2 the check could not run.`

const OPTIONS = 'Use --fix, --new, --suppress, --schemas, --tests, --json, --no-cache, --version or --help.'

const parse = (args: string[]) =>
	parseArgs({
		args: args.map(arg => (arg === '--new' ? '--new=' : arg)),
		allowPositionals: true,
		options: {
			fix: { type: 'boolean', default: false },
			help: { type: 'boolean', short: 'h', default: false },
			json: { type: 'boolean', default: false },
			new: { type: 'string' },
			'no-cache': { type: 'boolean', default: false },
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
	const since = values.new ?? null

	if (values.suppress && paths.length > 0) {
		throw new UsageError('--suppress accepts all findings at once. Run it without files or folders.')
	}

	if (values.suppress && since !== null) {
		throw new UsageError('--suppress accepts all findings at once. Run it without --new.')
	}

	return { ...values, cache: !values['no-cache'], configs, paths, since }
}
