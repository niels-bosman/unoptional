import { describe, test } from 'bun:test'
import { expectSilencedBy } from './support/workspace.ts'

const BOX = `export type Box = { width: number; height?: number } // ← height`
const FULL = `{ width: 1, height: 2 }`
const SHORT = `{ width: 1 }`

describe('stays silent about a field that one object lacks', () => {
	test.each<[string, string, (box: string) => string]>([
		['given to a function', `export const show = (box: Box) => box`, box => `show(${box})`],
		[
			'given to a function with more than one signature',
			`export function show(name: string): unknown\nexport function show(box: Box): unknown\nexport function show(part: unknown) { return part }`,
			box => `show(${box})`,
		],
		[
			'given to a second signature with more parameters',
			`export function show(name: string): unknown\nexport function show(name: string, box: Box): unknown\nexport function show(...parts: unknown[]) { return parts }`,
			box => `show('a', ${box})`,
		],
		[
			'given next to a generic parameter',
			`export const show = <T,>(name: T, box: Box) => [name, box]`,
			box => `show('a', ${box})`,
		],
		['given to a constructor', `export class show { constructor(readonly box: Box) {} }`, box => `new show(${box})`],
		[
			'given as one of many',
			`export const show = (name: string, ...boxes: Box[]) => [name, boxes]`,
			box => `show('a', ${FULL}, ${box})`,
		],
		[
			'given after a spread',
			`export const show = (name: string, size: number, box: Box) => [name, size, box]`,
			box => `const pair: [string, number] = ['a', 1]\nshow(...pair, ${box})`,
		],
		[
			'given to one of two functions',
			`const wide = (box: Box) => box.width\nconst high = (box: Box) => box\nexport const show = Math.random() > 1 ? wide : high`,
			box => `show(${box})`,
		],
		['given behind a question mark', `export const show = (box: Box) => box`, box => `show?.(${box})`],
		[
			'made by a function that is given',
			`export const show = (make: () => Box) => make()`,
			box => `show(() => (${box}))`,
		],
		[
			'inside another object',
			`export const show = (shelf: { boxes: Record<string, Box> }) => shelf`,
			box => `show({ boxes: { a: ${box} } })`,
		],
	])('%s', (_, shown, use) => {
		const using = (box: string) =>
			`import { show } from './show'\nimport type { Box } from './box'\n${use(box)}\nexport type Used = Box`
		const files = {
			'src/box.ts': BOX,
			'src/show.ts': `import type { Box } from './box'\n${shown}`,
			'src/main.ts': using(FULL),
		}

		return expectSilencedBy(files, { 'src/more.ts': using(SHORT) })
	})
})

describe('stays silent about a field that one object in markup lacks', () => {
	test.each<[string, string, (box: string) => string]>([
		[
			'given to a component',
			`export const Shelf = ({ box }: { box: Box }) => <i>{box.width}</i>`,
			box => `<Shelf box={${box}} />`,
		],
		[
			'given to a component by a spread',
			`export const Shelf = ({ box }: { box: Box }) => <i>{box.width}</i>`,
			box => `<Shelf {...{ box: ${box} }} />`,
		],
		[
			'given to a component in a list',
			`export const Shelf = ({ boxes }: { boxes: Box[] }) => <i>{boxes.length}</i>`,
			box => `<Shelf boxes={[${box}]} />`,
		],
		[
			'given to a component with more than one signature',
			`export function Shelf(props: { name: string; box: string[] }): ReactNode\nexport function Shelf(props: { box: Box }): ReactNode\nexport function Shelf(props: object) { return <i>{String(props)}</i> }`,
			box => `<><Shelf name="a" box={[]} /><Shelf box={${box}} /></>`,
		],
		[
			'given to a component that takes one of two shapes',
			`export const Shelf = (props: { kind: 'name'; name: string } | { kind: 'box'; box: Box }) => <i>{props.kind}</i>`,
			box => `<Shelf kind="box" box={${box}} />`,
		],
		[
			'given as a child',
			`export const Shelf = ({ children }: { children: (add: (box: Box) => void) => ReactNode }) => <i>{children(box => box.width)}</i>`,
			box => `<Shelf>{add => { add(${box}); return null }}</Shelf>`,
		],
	])('%s', (_, shown, use) => {
		const using = (name: string, box: string) =>
			`import { Shelf } from './shelf'\nimport type { Box } from './box'\nexport const ${name} = () => ${use(box)}\nexport type Used = Box`
		const files = {
			'src/box.ts': BOX,
			'src/shelf.tsx': `import { Component, type ReactNode } from 'react'\nimport type { Box } from './box'\n${shown}\nexport type Used = Component | ReactNode`,
			'src/main.tsx': using('Main', FULL),
		}

		return expectSilencedBy(files, { 'src/more.tsx': using('More', SHORT) })
	})
})

test.each<[string, string, (box: string) => string]>([
	['given to a generic function', `export const Shelf = <T extends Box>(box: T) => box`, box => `Shelf(${box})`],
	[
		'given in a list to a generic function',
		`export const Shelf = <T extends Box>(boxes: T[]) => boxes`,
		box => `Shelf([${FULL}, ${box}])`,
	],
	[
		'given to a generic function that is told the type',
		`export const Shelf = <T,>(part: T) => part`,
		box => `Shelf<Box>(${box})`,
	],
	[
		'given to the constructor of a parent class',
		`export class Shelf { constructor(readonly box: Box) {} }`,
		box => `class Own extends Shelf { constructor() { super(${box}) } }\nnew Own()`,
	],
	[
		'given to a generic component',
		`export const Shelf = <T extends Box>({ box }: { box: T }) => <i>{box.width}</i>`,
		box => `<Shelf box={${box}} />`,
	],
	[
		'given to a generic component that is told the type',
		`export const Shelf = <T,>({ box }: { box: T }) => <i>{String(box)}</i>`,
		box => `<><Shelf<string> box="a" /><Shelf<Box> box={${box}} /></>`,
	],
	[
		'given to a component that is a class',
		`export class Shelf extends Component<{ box: Box }> { render() { return <i>{this.props.box.width}</i> } }`,
		box => `<Shelf box={${box}} />`,
	],
])('stays silent about a field that one object lacks, %s', (_, shown, use) => {
	const files = { 'src/box.ts': `${BOX}\nexport const box: Box = ${FULL}` }
	const shelf = `import { Component, type ReactNode } from 'react'\nimport type { Box } from './box'\n${shown}\nexport type Used = Component | ReactNode`
	const more = `import { Shelf } from './shelf'\nimport type { Box } from './box'\nexport const more = () => { ${use(SHORT)} }\nexport type Used = Box`

	return expectSilencedBy(files, { 'src/shelf.tsx': shelf, 'src/more.tsx': more })
})
