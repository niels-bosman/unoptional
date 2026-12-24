import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { PROGRAM } from '../src/program.ts'
import { collectLicenses } from './licenses.ts'

const PLATFORMS: Record<string, string> = {
	'aarch64-apple-darwin': 'darwin-arm64',
	'aarch64-unknown-linux-musl': 'linux-arm64',
	'x86_64-apple-darwin': 'darwin-x64',
	'x86_64-pc-windows-msvc': 'win32-x64.exe',
	'x86_64-unknown-linux-musl': 'linux-x64',
}

const folder = resolve(import.meta.dirname, '../native')
const [target = ''] = process.argv.slice(2)
const profile = process.env.PROFILE ?? 'release'
const name = target === '' ? basename(PROGRAM) : PLATFORMS[target]

if (!name) {
	throw new Error(`Unknown target "${target}". Use ${Object.keys(PLATFORMS).join(', ')}.`)
}
const { status } = spawnSync(
	'cargo',
	['build', '--profile', profile, '--locked', '--target-dir', 'target', ...(target === '' ? [] : ['--target', target])],
	{ cwd: folder, stdio: 'inherit' },
)

if (status !== 0) {
	throw new Error('Cargo could not build the native checker. Install Rust from https://rustup.rs if it is missing.')
}
const program = join(folder, 'bin', name)

mkdirSync(join(folder, 'bin'), { recursive: true })
copyFileSync(join(folder, 'target', target, profile, `unoptional${extname(name)}`), program)
writeFileSync(join(folder, 'bin/LICENSES.txt'), collectLicenses(folder))
console.log(`Built ${program}`)
