import { describe, test } from 'bun:test'
import { box, through } from './support/reach.ts'
import { expectSilencedBy, type Files } from './support/workspace.ts'

const FILL = `import { type Box, box } from './box'\nexport const fill = (box: Box): void => {}\nfill(box)`

const crate = (body: string) =>
	`import { type Box, box } from './box'\nexport class Crate { ${body} }\nexport const crate = new Crate(box)`

describe('notices what TypeScript rejects through a function or a class', () => {
	test.each<[string, Files]>([
		[
			'through a parameter',
			through({ 'src/all.ts': FILL }, 'Parameters<typeof fill>[0]', `import { fill } from './all'`),
		],
		[
			'through the type of a function',
			through(
				{ 'src/all.ts': `${FILL}\nexport type Fill = typeof fill` },
				'Parameters<Fill>[0]',
				`import type { Fill } from './all'`,
			),
		],
		[
			'through another name for a function',
			through(
				{ 'src/all.ts': `${FILL}\nexport const pour = fill` },
				'Parameters<typeof pour>[0]',
				`import { pour } from './all'`,
			),
		],
		[
			'through an object with a function',
			through(
				{ 'src/all.ts': `${FILL}\nexport const all = { fill }` },
				`Parameters<(typeof all)['fill']>[0]`,
				`import { all } from './all'`,
			),
		],
		[
			'through a function with a renamed export',
			through(
				{ 'src/all.ts': `${FILL}\nexport { fill as pour }` },
				'Parameters<typeof pour>[0]',
				`import { pour } from './all'`,
			),
		],
		[
			'through a function that another file renames',
			through(
				{ 'src/fill.ts': FILL, 'src/all.ts': `export { fill as pour } from './fill'` },
				'Parameters<typeof pour>[0]',
				`import { pour } from './all'`,
			),
		],
		[
			'through a namespace import of a function',
			through({ 'src/all.ts': FILL }, 'Parameters<typeof all.fill>[0]', `import * as all from './all'`),
		],
		[
			'through a namespace import of a type that is exported in a list',
			through(
				{ 'src/all.ts': `import type { Box } from './box'\ntype Crate = Box\nexport type { Crate }` },
				'all.Crate',
				`import type * as all from './all'`,
			),
		],
		[
			'through a namespace import of an import that is exported again',
			through(
				{ 'src/all.ts': `import type { Box } from './box'\nexport type { Box }` },
				'all.Box',
				`import type * as all from './all'`,
			),
		],
		[
			'through a dynamic import of a default export',
			through(
				{ 'src/all.ts': `import { box } from './box'\nexport default box` },
				`Awaited<ReturnType<typeof load>>['default']`,
				`const load = () => import('./all')`,
			),
		],
		[
			'through a namespace import of export *',
			through({ 'src/all.ts': `export * from './box'` }, 'all.Box', `import type * as all from './all'`),
		],
		[
			'through a return type that names the parameter',
			through(
				{
					'src/fill.ts': `import { type Box, box } from './box'\nexport const fill = (own: Box): typeof own => own\nfill(box)`,
					'src/all.ts': `import { fill } from './fill'\nexport const filled = fill(null!)`,
				},
				'typeof filled',
				`import { filled } from './all'`,
			),
		],
		[
			'through a return type that comes from the parameter',
			through(
				{
					'src/fill.ts': `import { type Box, box } from './box'\nexport const fill = (own: Box) => own\nfill(box)`,
					'src/all.ts': `import { fill } from './fill'\nexport const filled = fill(null!)`,
				},
				'typeof filled',
				`import { filled } from './all'`,
			),
		],
		[
			'through a type that a callback gives',
			through(
				{
					'src/fill.ts': `import type { Box } from './box'\nexport const fill = <T,>({ make }: { make: (own: Box) => T }): T => make({ height: 1 })`,
					'src/all.ts': `import { fill } from './fill'\nexport const filled = fill({ make: box => box })`,
				},
				'typeof filled',
				`import { filled } from './all'`,
			),
		],
		[
			'through a function that no longer returns after a switch',
			{
				'src/fill.ts': `import type { Box } from './box'\nexport const fill = (own: Box, isTall: boolean) => { switch (typeof own.height) { case 'number': throw isTall } }`,
				'src/all.ts': `import { fill } from './fill'\nexport const filled = fill({ height: 1 }, true)`,
				'src/use.ts': `import { filled } from './all'\nexport const one: void extends typeof filled ? 1 : 2 = 1`,
			},
		],
		[
			'through a constructor',
			through(
				{ 'src/all.ts': crate('constructor(own: Box) {}') },
				'ConstructorParameters<typeof Crate>[0]',
				`import { Crate } from './all'`,
			),
		],
		[
			'through a private parameter of a constructor',
			through(
				{ 'src/all.ts': crate('constructor(private own: Box) {}') },
				'ConstructorParameters<typeof Crate>[0]',
				`import { Crate } from './all'`,
			),
		],
		[
			'through the constructor of a parent class',
			through(
				{
					'src/crate.ts': crate('constructor(own: Box) {}'),
					'src/all.ts': `import { Crate } from './crate'\nexport class Small extends Crate {}`,
				},
				'ConstructorParameters<typeof Small>[0]',
				`import { Small } from './all'`,
			),
		],
		[
			'through a field that the constructor gives a type',
			through(
				{ 'src/all.ts': crate('box; constructor(own: Box) { this.box = own }') },
				`Crate['box']`,
				`import type { Crate } from './all'`,
			),
		],
		[
			'through a private field by its name in brackets',
			through(
				{ 'src/all.ts': crate('constructor(_: unknown) {} private box: Box = box') },
				`Crate['box']`,
				`import type { Crate } from './all'`,
			),
		],
		[
			'through a private field behind a hidden error',
			through(
				{
					'src/crate.ts': crate('constructor(_: unknown) {} private box: Box = box'),
					'src/all.ts': `import type { Crate } from './crate'\n// @ts-ignore\nexport const get = (crate: Crate) => crate.box`,
				},
				'ReturnType<typeof get>',
				`import { get } from './all'`,
			),
		],
		[
			'through a public method that gives a private field',
			through(
				{ 'src/all.ts': crate('constructor(_: unknown) {} private box: Box = box; get() { return this.box }') },
				`ReturnType<Crate['get']>`,
				`import type { Crate } from './all'`,
			),
		],
		[
			'through a private field that is taken apart',
			through(
				{
					'src/all.ts': crate(
						'constructor(_: unknown) {} private box: Box = box; get() { const { box: own } = this; return own }',
					),
				},
				`ReturnType<Crate['get']>`,
				`import type { Crate } from './all'`,
			),
		],
		[
			'through a private method that is handed out',
			through(
				{
					'src/all.ts': crate(
						'constructor(own: Box) { this.fill(own) } private fill(own: Box): void {} get() { const { fill } = this; return fill }',
					),
				},
				`Parameters<ReturnType<Crate['get']>>[0]`,
				`import type { Crate } from './all'`,
			),
		],
		[
			'through a private field that decides which class fits',
			{
				'src/all.ts': `import type { Box } from './box'\nexport class Crate<T> { private read: {} extends Box ? () => T : (value: T) => void = null! }`,
				'src/use.ts': `import type { Crate } from './all'\nexport const widen = (crate: Crate<1>): Crate<number> => crate`,
			},
		],
		[
			'through an assertion that compares two values',
			through(
				{
					'src/assert.ts': `export function assertLike<T>(value: unknown, sample: T): asserts value is T {}`,
					'src/all.ts': `import { box } from './box'\nimport { assertLike } from './assert'\nconst value: unknown = box\nassertLike(value, box)\nexport const same = value`,
				},
				'typeof same',
				`import { same } from './all'`,
			),
		],
		[
			'through a value that is pushed to a list',
			through(
				{ 'src/all.ts': `import { box } from './box'\nconst list = []\nlist.push(box)\nexport const boxes = list` },
				'(typeof boxes)[number]',
				`import { boxes } from './all'`,
			),
		],
	])('%s', (_, twist) => expectSilencedBy(box, twist))

	test('through a function that no longer returns after a call', () =>
		expectSilencedBy(
			{
				'src/bell.ts': `export type Bell = { ring?: () => never } // ← ring\nexport const bell: Bell = { ring: () => { throw 1 } }`,
			},
			{
				'src/ring.ts': `import type { Bell } from './bell'\nexport const ring = (bell: Bell) => { bell.ring?.() }`,
				'src/all.ts': `import { ring } from './ring'\nexport const rung = ring({ ring: () => { throw 1 } })`,
				'src/use.ts': `import { rung } from './all'\nexport const one: void extends typeof rung ? 1 : 2 = 1`,
			},
		))
})
