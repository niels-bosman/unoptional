import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const inApp = (source: string) => ({ 'src/app.tsx': `${source}\nexport {}` })

describe('reports what every caller supplies in code from real apps', () => {
	test.each<[string, string]>([
		[
			'a function inside a function',
			`const run = () => { const pad = (size?: number) => size; return pad(1) } // ← size\nrun()`,
		],
		['an async function', `const load = async (page?: number) => page // ← page\nexport const first = await load(1)`],
		['a generic function', `const keep = <T,>(item: T, size?: number) => [item, size] // ← size\nkeep('a', 1)`],
		[
			'a default from an enum',
			`enum Size { Small, Large }\nconst pad = (size = Size.Small) => size // ← size\npad(Size.Large)`,
		],
		['a default of null', `const pad = (text: string | null = null) => text // ← text, text\npad('a')`],
		['a default of undefined', `const pad = (text: string | undefined = undefined) => text // ← text\npad('a')`],
		[
			'a call in a template',
			`const pad = (text?: string) => text // ← text\nexport const label = () => \`\${pad('a')}!\``,
		],
		[
			'a value narrowed by an early return',
			`const pad = (text?: string) => text // ← text\nexport const run = (text: string | undefined) => { if (!text) return; pad(text) }\nrun('a')\nrun(undefined)`,
		],
		[
			'a value with a fallback',
			`const pad = (text?: string) => text // ← text\nexport const run = (text: string | undefined) => pad(text ?? 'a')\nrun('a')\nrun(undefined)`,
		],
		[
			'a function whose type is used too',
			`function pad(size?: number) { return size } // ← size\nexport type Sizes = Parameters<typeof pad>\npad(1)`,
		],
		[
			'a constructor property with a default',
			`class Shop { constructor(private readonly size = 1) {} get() { return this.size } } // ← size\nnew Shop(2).get()`,
		],
		[
			'a value checked with as const satisfies',
			`type Box = { size?: number } // ← size\nexport const boxes = { a: { size: 1 } } as const satisfies Record<string, Box>`,
		],
		['a key in quotes', `type Box = { '1st'?: number } // ← 1st\nexport const box: Box = { '1st': 1 }`],
		[
			'a field behind Omit',
			`type Box = { size?: number; wide: number } // ← size\ntype Narrow = Omit<Box, 'wide'>\nexport const box: Narrow = { size: 1 }`,
		],
		[
			'a ref that starts empty',
			`import { useRef } from 'react'\ntype Box = { size?: number } // ← size\nexport const useBox = () => { const box = useRef<Box>(null); box.current = { size: 1 } }`,
		],
		[
			'a generic component',
			`function List<T>({ size, item }: { size?: number; item: T }) { return <i>{size}{String(item)}</i> } // ← size\nexport const App = () => <List size={2} item="a" />`,
		],
		[
			'props that extend those of an element',
			`import type { HTMLAttributes } from 'react'\ninterface Props extends HTMLAttributes<HTMLElement> { size?: number } // ← size\nconst Box = ({ size, ...rest }: Props) => <i {...rest}>{size}</i>\nexport const App = () => <Box size={2} />`,
		],
		[
			'props joined with those of an element',
			`import type { ComponentProps } from 'react'\ntype Props = ComponentProps<'i'> & { size?: number } // ← size\nconst Box = ({ size, ...rest }: Props) => <i {...rest}>{size}</i>\nexport const App = () => <Box size={2} />`,
		],
	])('%s', (_, source) => expectMarked(inApp(source)))

	test('a function mocked in a test', () =>
		expectMarked({
			'src/pad.ts': `const pad = (size?: number) => size // ← size\npad(1)\nexport { pad }`,
			'src/pad.test.ts': `declare const mock: (path: string, make: () => object) => void\nmock('./pad', () => ({ pad: () => 1 }))`,
		}))
})

describe('stays silent about a field in code from real apps', () => {
	const BOX = `type Box = { width: number; height?: number }`
	const good = `export const good: Box = { width: 1, height: 1 }`

	test.each<[string, string]>([
		[
			'that entries of any fill',
			`const entries: [string, any][] = []\nexport const box: Box = Object.fromEntries(entries) as any`,
		],
		['that a message from another window has', `export const read = (event: MessageEvent<Box>) => event.data.height`],
		[
			'that a loop over any fills',
			`declare const loose: any\nexport const run = (use: (box: Box) => void) => { let box: Box; for (box of loose) use(box) }`,
		],
		[
			'that a list of any fills',
			`declare const loose: any[]\nexport const boxes = (): Box[] => loose.map(item => item)`,
		],
		[
			'that an answer from a server fills',
			`export const load = (): Promise<Box> => fetch('/box').then(answer => answer.json())`,
		],
		[
			'that several answers fill',
			`export const load = async () => { const [box]: [Box] = await Promise.all([fetch('/box').then(answer => answer.json())]); return box }`,
		],
		[
			'that a function writes by its key',
			`export const write = <K extends keyof Box>(box: Box, key: K, value: Box[K]) => { box[key] = value }\nwrite(good, 'height', undefined)`,
		],
		['that is deleted by its key', `export const drop = (box: Box) => { delete box['height'] }`],
		[
			'that an update takes away',
			`export const patch = (box: Box, part: Partial<Box>): Box => ({ ...box, ...part })\npatch(good, { height: undefined })`,
		],
		[
			'that an update of another type takes away',
			`export const patch = (box: Box, part: { height?: number }): Box => ({ ...box, ...part })`,
		],
		['that Omit removes', `export const widen = (box: Omit<Box, 'height'>): Box => box`],
		['that a class leaves out', `export class Crate { width = 1 }\nexport const box: Box = new Crate()`],
	])('%s', (_, code) => expectSilencedBy(inApp(`${BOX} // ← height\n${good}`), inApp(`${BOX}\n${good}\n${code}`)))
})

describe('stays silent about a component in code from real apps', () => {
	const CHIP = `export const Chip = ({ label }: { label?: string }) => <i>{label}</i>`
	const files: Files = {
		'src/chip.tsx': `${CHIP} // ← label`,
		'src/app.tsx': `import { Chip } from './chip'\nexport const App = () => <Chip label="a" />`,
	}

	test.each<[string, string]>([
		['used through a namespace', `import * as Kit from './chip'\nexport const Page = () => <Kit.Chip />`],
		[
			'that is part of another component',
			`import { Chip } from './chip'\nexport const Card = { Chip }\nexport const Page = () => <Card.Chip />`,
		],
		[
			'that is attached to another component',
			`import { Chip } from './chip'\nconst Base = () => <i />\nexport const Card = Object.assign(Base, { Chip })\nexport const Page = () => <Card.Chip />`,
		],
		[
			'that gets props which may be missing',
			`import { Chip } from './chip'\nexport const Page = (props: { chip: { label: string } | null }) => <Chip {...props.chip} />`,
		],
	])('%s', (_, page) => expectSilencedBy(files, { 'src/page.tsx': page }))
})

describe('stays silent about a parameter in code from real apps', () => {
	const PAD = `const pad = (size?: number) => size`
	const SHOP = `class Shop { constructor(readonly size?: number) {} }`

	test.each<[string, string, string]>([
		['of a function that window gets', PAD, `pad(1)\nObject.assign(window, { pad })`],
		['of a function in a list', PAD, `pad(1)\nexport const pads = [pad]`],
		[
			'of a function wrapped with its own parameters',
			PAD,
			`pad(1)\nexport const wrap = (...sizes: Parameters<typeof pad>) => pad(...sizes)\nwrap()`,
		],
		['of a class that super calls', SHOP, `new Shop(1)\nexport class Store extends Shop { constructor() { super() } }`],
		['of a class in a list', SHOP, `new Shop(1)\nexport const shops: Array<new () => Shop> = [Shop]`],
	])('%s', (_, declared, use) =>
		expectSilencedBy(inApp(`${declared} // ← size\n${use.split('\n')[0]}`), inApp(`${declared}\n${use}`)),
	)
})
