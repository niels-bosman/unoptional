import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const box: Files = {
	'src/box.ts': `export type Box = { height?: number } // ← height\nexport const box: Box = { height: 1 }`,
}

const acceptsNothing = (type: string, imports = '') =>
	`${imports}\nexport const one: {} extends ${type} ? 1 : 2 = 1\nexport {}`

const through = (link: Files, type: string, imports = '') => ({ ...link, 'src/use.ts': acceptsNothing(type, imports) })

describe('notices what TypeScript rejects in a file that gets the type', () => {
	test.each<[string, Files]>([
		['from an import', through({}, 'Box', `import type { Box } from './box'`)],
		['from a namespace import', through({}, 'boxes.Box', `import * as boxes from './box'`)],
		['from an import type', through({}, `import('./box').Box`)],
		['from import equals', through({}, 'Crate', `import * as boxes from './box'\nimport Crate = boxes.Box`)],
		[
			'from a dynamic import',
			through({}, `Awaited<ReturnType<typeof load>>['box']`, `const load = () => import('./box')`),
		],
		['through export *', through({ 'src/all.ts': `export * from './box'` }, 'Box', `import type { Box } from './all'`)],
		[
			'through export * as',
			through({ 'src/all.ts': `export * as boxes from './box'` }, 'boxes.Box', `import { boxes } from './all'`),
		],
		[
			'through a renamed export',
			through(
				{ 'src/all.ts': `export type { Box as Crate } from './box'` },
				'Crate',
				`import type { Crate } from './all'`,
			),
		],
		[
			'through a default export',
			through(
				{ 'src/all.ts': `export type { Box as default } from './box'` },
				'Crate',
				`import type Crate from './all'`,
			),
		],
		[
			'through two type aliases',
			through(
				{ 'src/all.ts': `import type { Box } from './box'\ntype Inner = { box: Box }\nexport type Outer = Inner` },
				`Outer['box']`,
				`import type { Outer } from './all'`,
			),
		],
		[
			'through an inferred return type',
			through(
				{ 'src/all.ts': `import { box } from './box'\nexport const get = () => box` },
				'ReturnType<typeof get>',
				`import { get } from './all'`,
			),
		],
		[
			'through an inferred class field',
			through(
				{ 'src/all.ts': `import { box } from './box'\nexport class Shelf { box = box }` },
				`Shelf['box']`,
				`import type { Shelf } from './all'`,
			),
		],
		[
			'through a declaration file',
			through(
				{ 'src/crate.d.ts': `import type { Box } from './box'\nexport type Crate = Box` },
				'Crate',
				`import type { Crate } from './crate'`,
			),
		],
		['through a global type', through({ 'src/global.d.ts': `type Crate = import('./box').Box` }, 'Crate')],
		[
			'through a global variable',
			through(
				{ 'src/global.ts': `declare global { const crate: typeof import('./box')['box'] }\nexport {}` },
				'typeof crate',
			),
		],
		[
			'through a member of a global interface',
			through(
				{
					'src/global.ts': `import type { Box } from './box'\ndeclare global { interface Window { crate: Box } }\nexport {}`,
				},
				`Window['crate']`,
			),
		],
		[
			'through an extended module',
			through(
				{
					'src/registry.ts': `export interface Registry { name: string }`,
					'src/extend.ts': `import type { Box } from './box'\ndeclare module './registry' { interface Registry { crate: Box } }`,
				},
				`Registry['crate']`,
				`import type { Registry } from './registry'`,
			),
		],
		[
			'through a declared module',
			through(
				{
					'tsconfig.json': config({ paths: { '@/*': ['./src/*'] } }),
					'src/shim.d.ts': `declare module '@/crates' { export type { Box as Crate } from '@/box' }`,
				},
				'Crate',
				`import type { Crate } from '@/crates'`,
			),
		],
		[
			'through a file that only another project can follow',
			{
				'tsconfig.json': config({ paths: { '@/*': ['./src/*'] } }),
				'src/tsconfig.json': config(),
				'src/crate.ts': `export type { Box as Crate } from './box'`,
				'src/all.ts': `export * from '@/crate'`,
				'use.ts': acceptsNothing('Crate', `import type { Crate } from './src/all'`),
			},
		],
		['in a script without imports', { 'src/use.ts': `const one: {} extends import('./box').Box ? 1 : 2 = 1` }],
	])('%s', (_, twist) => expectSilencedBy(box, twist))
})

test('keeps the finding when the file that gets the type accepts the change', () =>
	expectMarked({ ...box, 'src/use.ts': `import type { Box } from './box'\nexport const size: Box['height'] = 1` }))
