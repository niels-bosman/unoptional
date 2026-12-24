import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { memoize } from './collections.ts'
import { isDeclarationFile } from './file-names.ts'
import { isRecord, parseJson } from './json.ts'

const SOURCE = /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/
const TEST =
	/(?:^|\/)(?:__tests__|__mocks__|__fixtures__|fixtures|tests?|e2e|cypress|\.storybook)\/|\.(?:test|spec|test-d|stories|story|cy|e2e|mocks?|fixtures?)\.[^/]+$/

export const BYTE_ORDER_MARK = /^\uFEFF/

export type Workspace = {
	root: string
	configs: string[]
	sources: ReadonlySet<string>
	listed: ReadonlySet<string>
	packageNames: ReadonlySet<string>
	isTest: (file: string) => boolean
	isPublished: (file: string) => boolean
	read: (file: string) => string
}

const entriesOf = (folder: string) => {
	try {
		return readdirSync(folder, { withFileTypes: true })
	} catch {
		return []
	}
}

const walkFolder = (root: string, folder: string): string[] =>
	entriesOf(join(root, folder))
		.filter(({ name }) => name !== 'node_modules' && name !== '.git')
		.flatMap(entry => {
			const path = join(folder, entry.name)

			return entry.isDirectory() ? walkFolder(root, path) : [path]
		})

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
		return walkFolder(root, '')
	}
}

const read = (file: string) => readFileSync(file, 'utf8').replace(BYTE_ORDER_MARK, '')

const readManifest = (file: string) => {
	const content = parseJson(read(file))
	const manifest = isRecord(content) ? content : {}

	return { names: typeof manifest.name === 'string' ? [manifest.name] : [], isPrivate: manifest.private === true }
}

const deepestFirst = (a: string, b: string) => b.split('/').length - a.split('/').length || (a < b ? -1 : 1)

export const describeWorkspace = (root: string, files: string[]): Workspace => {
	const manifests = new Map(
		files.filter(file => basename(file) === 'package.json').map(file => [dirname(file), readManifest(file)]),
	)
	const isPublishedFolder: (directory: string) => boolean = memoize(
		directory => directory,
		directory => {
			const manifest = manifests.get(directory)
			const parent = dirname(directory)

			if (manifest) {
				return !manifest.isPrivate
			}

			return directory !== root && parent !== directory && isPublishedFolder(parent)
		},
	)

	return {
		root,
		configs: files.filter(file => basename(file) === 'tsconfig.json').toSorted(deepestFirst),
		listed: new Set(files),
		sources: new Set(files.filter(file => SOURCE.test(file) && !isDeclarationFile(file))),
		packageNames: new Set([...manifests.values()].flatMap(({ names }) => names)),
		isTest: file => TEST.test(relative(root, file)),
		isPublished: file => isPublishedFolder(dirname(file)),
		read,
	}
}

export const openWorkspace = (folder: string) => {
	const root = realpathSync(resolve(folder))

	return describeWorkspace(
		root,
		listFiles(root)
			.map(file => join(root, file))
			.filter(file => statSync(file, { throwIfNoEntry: false })?.isFile()),
	)
}
