import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CompilerOptions } from 'typescript/sync'
import { memoize } from '../collections.ts'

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

const folderOfTypes = (folder: string, name: string): string => {
	const found = [join(folder, 'node_modules/@types', name), join(folder, 'node_modules', name)].find(existsSync)

	if (found) {
		return realpathSync(found)
	}

	return dirname(folder) === folder ? name : folderOfTypes(dirname(folder), name)
}

const settingsOf = ({ config, files, options }: ParsedConfig) => {
	const folder = dirname(config)
	const { types = [] } = options
	const relevant = Object.entries(options).filter(([name]) => !OPTIONS_WITHOUT_EFFECT_ON_TYPES.has(name))
	const standsAlone = types.includes('*') || files.some(file => !/\.[cm]?[jt]sx?$/.test(file))

	return JSON.stringify([
		relevant.toSorted(([a], [b]) => a.localeCompare(b)),
		types.map(name => folderOfTypes(folder, name)),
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
	const alikeBySettings = [...Map.groupBy(claimFiles(configs), settingsOf).values()]
	const alikeByGlobals = alikeBySettings.flatMap(alike =>
		alike.length > 1 ? [...Map.groupBy(alike, parsed => globalsOf(parsed).join('\n')).values()] : [alike],
	)

	return alikeByGlobals.flatMap(alike =>
		alike.slice(0, 1).map(first => ({
			config: first.config,
			files: alike.length > 1 ? [...new Set([...alike.flatMap(({ own }) => own), ...globalsOf(first)])] : first.files,
			isMerged: alike.length > 1,
		})),
	)
}
