import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CompilerOptions } from 'typescript/sync'
import { listOf, memoize } from '../collections.ts'

export type Program = { config: string; files: string[]; isMerged: boolean }
export type ParsedConfig = { config: string; files: string[]; options: CompilerOptions }
type ClaimedConfig = ParsedConfig & { own: string[] }

const OPTIONS_WITHOUT_EFFECT_ON_TYPES = new Set([
	'composite',
	'configFilePath',
	'declaration',
	'declarationDir',
	'declarationMap',
	'emitDeclarationOnly',
	'incremental',
	'inlineSourceMap',
	'inlineSources',
	'noEmit',
	'outDir',
	'removeComments',
	'rootDir',
	'sourceMap',
	'tsBuildInfoFile',
])

const DECLARES_FOR_OTHERS = /\bdeclare\s+(?:global|module)\b/
const IS_MODULE = /^\s*(?:import(?!\s*[.(])|export)\b/m
const DECLARES_SOMETHING =
	/^\s*(?:(?:declare|abstract|async)\s+)*(?:class|const|enum|function|interface|let|module|namespace|type|using|var)\b/m

const PACKAGE_NAME = /^(?!\.)(?:@[^/]+\/)?[^/]+/
const TYPE_REFERENCE = /^\/\/\/\s*<reference\s+types=["']([^"']+)["']\s*\/>$/

const packageFolder = (folder: string, name: string): string[] => {
	const typesName = name.replace(/^@([^/]+)\//, '$1__')
	const found = [join(folder, 'node_modules/@types', typesName), join(folder, 'node_modules', name)].find(existsSync)

	if (found) {
		return [realpathSync(found)]
	}

	return dirname(folder) === folder ? [] : packageFolder(dirname(folder), name)
}

const originOfTypes = (folder: string, types: string) => {
	const [name = types] = PACKAGE_NAME.exec(types) ?? []
	const [origin = folder] = packageFolder(folder, name)

	return `${types} from ${origin}`
}

const settingsOf = ({ config, files, options }: ParsedConfig) => {
	const folder = dirname(config)
	const { types = [] } = options
	const relevant = Object.entries(options).filter(([name]) => !OPTIONS_WITHOUT_EFFECT_ON_TYPES.has(name))
	const standsAlone = types.includes('*') || files.some(file => !/\.[cm]?[jt]sx?$/.test(file))

	return JSON.stringify([
		relevant.toSorted(([a], [b]) => a.localeCompare(b)),
		types.map(name => originOfTypes(folder, name)),
		standsAlone ? config : '',
	])
}

const isGlobal = (file: string, read: (file: string) => string) => {
	if (/\.d\.[cm]?ts$/.test(file)) {
		return true
	}
	const text = read(file)

	return DECLARES_FOR_OTHERS.test(text) || (!IS_MODULE.test(text) && DECLARES_SOMETHING.test(text))
}

const originsOfGlobals = (file: string, read: (file: string) => string) => {
	const lines = read(file)
		.split('\n')
		.map(line => line.trim())
		.filter(line => line !== '' && !/^\/\/(?!\/\s*<)/.test(line))
	const references = lines.flatMap(line => listOf(TYPE_REFERENCE.exec(line)?.[1]))

	return references.length > 0 && references.length === lines.length
		? references.map(types => originOfTypes(dirname(file), types))
		: [file]
}

const claimFiles = (configs: ParsedConfig[]): ClaimedConfig[] => {
	const taken = new Set<string>()

	return configs.map(parsed => {
		const own = parsed.files.filter(file => !taken.has(file))

		for (const file of own) {
			taken.add(file)
		}

		return { ...parsed, own }
	})
}

export const mergePrograms = (configs: ParsedConfig[], read: (file: string) => string): Program[] => {
	const globalsOf = memoize(
		({ config }: ParsedConfig) => config,
		({ files }) => files.filter(file => isGlobal(file, read)).toSorted(),
	)
	const originsOf = (parsed: ParsedConfig) =>
		[...new Set(globalsOf(parsed).flatMap(file => originsOfGlobals(file, read)))].toSorted().join('\n')
	const alikeBySettings = [...Map.groupBy(claimFiles(configs), settingsOf).values()]
	const alikeByGlobals = alikeBySettings.flatMap(alike =>
		alike.length > 1 ? [...Map.groupBy(alike, parsed => originsOf(parsed)).values()] : [alike],
	)

	return alikeByGlobals.flatMap(alike =>
		alike.slice(0, 1).map(first => ({
			config: first.config,
			files: alike.length > 1 ? [...new Set([...alike.flatMap(({ own }) => own), ...globalsOf(first)])] : first.files,
			isMerged: alike.length > 1,
		})),
	)
}
