import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, parse, resolve } from 'node:path'
import manifest from '../package.json' with { type: 'json' }

const LICENSES = 'LICENSES.txt'

const root = resolve(import.meta.dirname, '..')
const programs = join(root, 'checker/bin')
const [folder = ''] = process.argv.slice(2)

if (folder === '') {
	throw new Error('Name the folder to write the packages to.')
}
const { author, homepage, license, name, repository, version } = manifest

const writePackage = (own: string, content: object) => {
	mkdirSync(join(folder, own), { recursive: true })
	copyFileSync(join(root, 'LICENSE'), join(folder, own, 'LICENSE'))
	writeFileSync(join(folder, own, 'package.json'), `${JSON.stringify(content, null, 2)}\n`)
}

const systems = readdirSync(programs)
	.filter(file => file !== LICENSES)
	.map(program => {
		const system = parse(program).name
		const [os = '', cpu = ''] = system.split('-')

		writePackage(system, {
			name,
			version: `${version}-${system}`,
			description: `The checker of ${name} for ${system}`,
			license,
			author,
			homepage,
			repository,
			os: [os],
			cpu: os === 'win32' ? [cpu, 'arm64'] : [cpu],
			preferUnplugged: true,
		})
		copyFileSync(join(programs, program), join(folder, system, program))
		copyFileSync(join(programs, LICENSES), join(folder, system, LICENSES))

		return system
	})

writePackage(name, {
	...manifest,
	scripts: {},
	optionalDependencies: Object.fromEntries(
		systems.map(system => [`${name}-${system}`, `npm:${name}@${version}-${system}`]),
	),
})
copyFileSync(join(root, 'README.md'), join(folder, name, 'README.md'))

const { status } = spawnSync(
	process.execPath,
	[
		join(root, 'node_modules/typescript/bin/tsc'),
		'-p',
		'tsconfig.build.json',
		'--outDir',
		resolve(folder, name, 'dist'),
	],
	{ cwd: root, stdio: 'inherit' },
)

if (status !== 0) {
	throw new Error('TypeScript could not build the package.')
}
console.log(`Wrote ${name} ${version} for ${systems.join(', ')}`)
