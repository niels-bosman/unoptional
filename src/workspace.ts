import { execFileSync } from 'node:child_process'
import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'

const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/
const TEST =
	/(?:^|\/)(?:__tests__|__mocks__|__fixtures__|fixtures|tests?|e2e|cypress|\.storybook)\/|\.(?:test|spec|test-d|stories|story|cy|e2e|mocks?|fixtures?)\.[^/]+$/

export type Workspace = {
	root: string
	/** Every `tsconfig.json`, deepest folder first, so a file is read with the config closest to it. */
	configs: string[]
	/** Source files that git tracks or would track. Generated and ignored files are left out. */
	sources: ReadonlySet<string>
	packageNames: ReadonlySet<string>
	isTest: (file: string) => boolean
	/** True when the package may be installed by code outside this workspace. */
	isPublished: (file: string) => boolean
	/** Without a byte order mark, because TypeScript does not count it in positions. */
	read: (file: string) => string
}

/** At the start of a file it only says how the text is stored. */
export const BYTE_ORDER_MARK = /^\uFEFF/

const listFiles = (root: string) => {
	try {
		return execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
			cwd: root,
			encoding: 'utf8',
			maxBuffer: 1 << 28,
			stdio: ['ignore', 'pipe', 'ignore'],
		})
			.split('\0')
			.filter(file => file !== '')
	} catch {
		return globSync('**/*.*', { cwd: root, exclude: file => file === 'node_modules' || file === '.git' })
	}
}

const readManifest = (file: string): { name?: unknown; private?: unknown } => JSON.parse(readFileSync(file, 'utf8'))

export const openWorkspace = (folder: string): Workspace => {
	const root = realpathSync(resolve(folder))
	const files = listFiles(root)
		.map(file => join(root, file))
		.filter(file => existsSync(file))
	const manifests = new Map(
		files.filter(file => basename(file) === 'package.json').map(file => [dirname(file), readManifest(file)]),
	)
	const published = new Map<string, boolean>()

	const isPublishedFolder = (directory: string): boolean => {
		const known = published.get(directory)

		if (known !== undefined) {
			return known
		}
		const manifest = manifests.get(directory)
		const parent = dirname(directory)
		const isRoot = directory === root || parent === directory
		const answer = manifest ? manifest.private !== true : !isRoot && isPublishedFolder(parent)

		published.set(directory, answer)

		return answer
	}

	return {
		root,
		configs: files
			.filter(file => basename(file) === 'tsconfig.json')
			.sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b)),
		sources: new Set(files.filter(file => SOURCE.test(file) && !/\.d\.[cm]?ts$/.test(file))),
		packageNames: new Set([...manifests.values()].flatMap(({ name }) => (typeof name === 'string' ? [name] : []))),
		isTest: file => TEST.test(relative(root, file)),
		isPublished: file => isPublishedFolder(dirname(file)),
		read: file => readFileSync(file, 'utf8').replace(BYTE_ORDER_MARK, ''),
	}
}
