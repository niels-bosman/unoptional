import { describe, test } from 'bun:test'
import { expectMarked } from './support/workspace.ts'

const inApp = (source: string) => ({ 'src/app.tsx': `${source}\nexport {}` })

describe('does not find yet', () => {
	test.failing.each<[string, string]>([
		['a method of an object', `const shop = { pad: (size?: number) => size } // ← size\nshop.pad(1)`],
		['a public method', `class Shop { pad(size?: number) { return size } } // ← size\nnew Shop().pad(1)`],
		['a static method', `class Shop { static pad(size?: number) { return size } } // ← size\nShop.pad(1)`],
		[
			'a function that a function returns',
			`const make = () => { const pad = (size?: number) => size; return { pad } } // ← size\nmake().pad(1)`,
		],
		[
			'a property that the constructor sets',
			`class Shop { size?: number; constructor() { this.size = 1 } } // ← size\nexport const shop = new Shop()`,
		],
		[
			'an object that a callback returns',
			`type Box = { size?: number } // ← size\nexport const boxes = (sizes: number[]): Box[] => sizes.map(size => ({ size }))`,
		],
		[
			'props of a class component',
			`import { Component } from 'react'\nclass Box extends Component<{ size?: number }> { render() { return <i>{this.props.size}</i> } } // ← size\nexport const App = () => <Box size={2} />`,
		],
		['an item of a tuple', `type Pair = [name: string, size?: number] // ← size\nexport const pair: Pair = ['a', 1]`],
		[
			'a field set after the object is made',
			`type Box = { size?: number } // ← size\nexport const make = () => { const box: Box = {}; box.size = 1; return box }`,
		],
		['a function called where it is written', `export const size = ((size?: number) => size)(1) // ← size`],
		[
			'an object given to our own generic function',
			`type Box = { size?: number } // ← size\nconst keep = <T,>(item: T): T => item\nexport const box = keep<Box>({ size: 1 })`,
		],
	])('%s', (_, source) => expectMarked(inApp(source)))
})

describe('still reports by mistake', () => {
	const BOX = `type Box = { height?: number }\nexport const good: Box = { height: 1 }`

	test.failing.each<[string, string]>([
		[
			'a field deleted by a function with a looser type',
			`${BOX}\nconst wipe = (box: { height?: number }) => { delete box.height }\nwipe(good)`,
		],
		[
			'a prop that cloneElement takes away',
			`import { cloneElement, type ReactElement } from 'react'\nconst Chip = ({ label }: { label?: string }) => <i>{label}</i>\nconst Wrap = ({ children }: { children: ReactElement<any> }) => cloneElement(children, { label: undefined })\nexport const App = () => <Wrap><Chip label="a" /></Wrap>`,
		],
	])('%s', (_, source) => expectMarked(inApp(source)))

	test.failing('a prop that only a helper of a published package names', () =>
		expectMarked({
			'package.json': '{ "name": "shop" }',
			'src/shop.tsx': `import type { FC } from 'react'\ntype Props = { label?: string }\nconst named = (view: FC<Props>) => Object.assign(view, { displayName: 'Chip' })\nexport const Chip = named(({ label }) => <i>{label}</i>)\nexport const app = <Chip label="a" />`,
		}),
	)
})
