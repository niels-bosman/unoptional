#!/usr/bin/env node
import { runCommand } from './command/index.ts'
import { UsageError } from './errors.ts'

try {
	const { exitCode, output } = await runCommand(process.cwd(), process.argv.slice(2))

	console.log(output)
	process.exitCode = exitCode
} catch (error) {
	console.error(error instanceof UsageError ? error.message : error)
	process.exitCode = 2
}
