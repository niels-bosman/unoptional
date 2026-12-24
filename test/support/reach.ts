import type { Files } from './workspace.ts'

export const box: Files = {
	'src/box.ts': `export type Box = { height?: number } // ← height\nexport const box: Box = { height: 1 }`,
}

export const acceptsNothing = (type: string, imports = '') =>
	`${imports}\nexport const one: {} extends ${type} ? 1 : 2 = 1\nexport {}`

export const through = (link: Files, type: string, imports = '') => ({
	...link,
	'src/use.ts': acceptsNothing(type, imports),
})
