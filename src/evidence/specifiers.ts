import type { Workspace } from '../workspace.ts'

const isAsset = (specifier: string) =>
	/\.(?!(?:[cm]?[jt]sx?|vue|svelte|astro)$)[a-z\d]+(?:\?.*)?$/i.test(specifier) || specifier.includes('?')

const pointsIntoWorkspace = (specifier: string, { packageNames }: Workspace) =>
	/^(?:[@~#$]?\/|\.|#)/.test(specifier) ||
	[...packageNames].some(name => specifier === name || specifier.startsWith(`${name}/`))

export const shouldResolve = (specifier: string, workspace: Workspace) =>
	pointsIntoWorkspace(specifier, workspace) && !isAsset(specifier)
