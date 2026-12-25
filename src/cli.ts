#!/usr/bin/env node
import { styleText } from 'node:util'
import { runCommand } from './command/index.ts'
import { UsageError } from './errors.ts'

try {
	const { exitCode, output } = await runCommand(process.cwd(), process.argv.slice(2))

	console.log(output)
	process.exitCode = exitCode
} catch (error) {
	const prefix = styleText('red', 'Error:', { stream: process.stderr })

	console.error(...(error instanceof UsageError ? [prefix, error.message] : [error]))
	process.exitCode = 2
}
