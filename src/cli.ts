#!/usr/bin/env node
import { nodeProblem } from './node.ts'

if (nodeProblem === '') {
	await import('./main.ts')
} else {
	console.error(`Error: ${nodeProblem}`)
	process.exitCode = 2
}
