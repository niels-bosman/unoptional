import { readFileSync } from './platform'
import type { Settings } from './types'

const fallback: Settings = { port: 3000, logLevel: 'info', database: { url: 'memory:', poolSize: 1 } }

export const loadSettings = (file: string): Settings => {
	try {
		return JSON.parse(readFileSync(file, 'utf8'))
	} catch {
		return fallback
	}
}
