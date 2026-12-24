import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { isRecord, parseJson } from '../src/json.ts'

type Crate = { name: string; version: string; manifest_path: string }

const isCrate = (value: unknown): value is Crate => isRecord(value) && typeof value.manifest_path === 'string'

const licensesOf = ({ manifest_path: manifest, name, version }: Crate) => {
	const folder = dirname(manifest)
	const files = readdirSync(folder).filter(file => /^(?:licen[cs]e|notice|copying)/i.test(file))

	return files.map(file => ({ crate: `${name} ${version}`, text: readFileSync(join(folder, file), 'utf8').trim() }))
}

export const collectLicenses = (folder: string) => {
	const { stdout } = spawnSync('cargo', ['metadata', '--locked', '--format-version', '1'], {
		cwd: folder,
		encoding: 'utf8',
		maxBuffer: 1 << 28,
	})
	const metadata = parseJson(stdout)
	const crates = isRecord(metadata) && Array.isArray(metadata.packages) ? metadata.packages.filter(isCrate) : []

	if (crates.length === 0) {
		throw new Error('Cargo does not list the crates of the native checker.')
	}
	const byText = Map.groupBy(crates.flatMap(licensesOf), ({ text }) => text)
	const sections = [...byText].map(([text, own]) => `${own.map(({ crate }) => crate).join(', ')}\n\n${text}`)

	return `The native checker contains these open-source libraries.\n\n${sections.join(`\n\n${'-'.repeat(80)}\n\n`)}\n`
}
