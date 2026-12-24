import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const published = { 'package.json': '{ "name": "shop" }' }

const COMPONENT = `import { memo } from 'react'\ntype Props = { label?: string } // ← label\nconst Base = ({ label }: Props) => <i>{label}</i>`

const MAKER = `type Options = { size?: number } // ← size\nconst make = () => (options: Options) => options.size`

describe('stays silent about what a published package hands to others', () => {
	test.each<[string, string]>([
		[
			'a component exported through memo',
			`${COMPONENT}\nexport const Chip = memo(Base)\nexport const app = <Chip label="a" />`,
		],
		[
			'a component that memo makes the default export',
			`${COMPONENT}\nexport default memo(Base)\nexport const app = <Base label="a" />`,
		],
		[
			'a component that a helper makes',
			`import type { FC } from 'react'\ntype Props = { label?: string } // ← label\nconst named = (view: FC<Props>) => Object.assign(view, { displayName: 'Chip' })\nexport const Chip = named(({ label }: Props) => <i>{label}</i>)\nexport const app = <Chip label="a" />`,
		],
		[
			'a function that a helper makes',
			`type Options = { size?: number } // ← size\nconst once = <T,>(run: T): T => run\nexport const open = once((options: Options) => options.size)\nopen({ size: 1 })`,
		],
		[
			'a method of a class',
			`type Options = { size?: number } // ← size\nexport class Shop { open(options: Options) { return options.size } }\nnew Shop().open({ size: 1 })`,
		],
		[
			'a function that a function returns',
			`type Options = { size?: number } // ← size\nexport const create = () => (options: Options) => options.size\ncreate()({ size: 1 })`,
		],
		[
			'a method of an object that a function returns',
			`type Options = { size?: number } // ← size\nexport const create = () => ({ open: (options: Options) => options.size })\ncreate().open({ size: 1 })`,
		],
		[
			'a named function in an object that a function returns',
			`type Options = { size?: number } // ← size\nexport const create = () => {\nconst open = (options: Options) => options.size\nreturn { open }\n}\ncreate().open({ size: 1 })`,
		],
		[
			'a method of an exported object',
			`type Options = { size?: number } // ← size\nexport const shop = { open: (options: Options) => options.size }\nshop.open({ size: 1 })`,
		],
		[
			'a type inside an exported type',
			`type Shelf = { size?: number } // ← size\nexport interface Shop { shelf: Shelf }\nexport const shop: Shop = { shelf: { size: 1 } }`,
		],
		[
			'a component whose type only the helper names',
			`import type { FC } from 'react'\ntype Props = { label?: string } // ← label\nconst named = (view: FC<Props>) => Object.assign(view, { displayName: 'Chip' })\nexport const Chip = named(({ label }) => <i>{label}</i>)\nexport const app = <Chip label="a" />`,
		],
		['a function that our own function made', `${MAKER}\nexport const open = make()\nopen({ size: 1 })`],
		['a function that is exported later', `${MAKER}\nconst open = make()\nopen({ size: 1 })\nexport { open }`],
		['a function that is the default export', `${MAKER}\nexport default make()\nmake()({ size: 1 })`],
		[
			'an object of a class that is not exported',
			`type Options = { size?: number } // ← size\nclass Shop { open(options: Options) { return options.size } }\nexport const shop = new Shop()\nshop.open({ size: 1 })`,
		],
	])('%s', (_, source) => expectSilencedBy({ 'src/shop.tsx': source }, published))

	test.each<[string, string]>([
		['a list of files to publish', `"files": ["dist"]`],
		['settings for publishing', `"publishConfig": { "access": "public" }`],
	])('and about a private package that still has %s', (_, field) =>
		expectSilencedBy(
			{ 'src/shop.ts': `export const pad = (size?: number) => size // ← size\npad(1)` },
			{ 'package.json': `{ "name": "shop", "private": true, ${field} }` },
		),
	)

	test('and about what an app hands to a script without types', () =>
		expectSilencedBy(
			{ 'src/shop.ts': `${MAKER}\nexport const open = make()\nopen({ size: 1 })` },
			{ 'scripts/run.js': `import { open } from '../src/shop'\nopen({})` },
		))
})

describe('reports what a published package keeps to itself', () => {
	test.each<[string, string]>([
		['a function', `const pad = (size?: number) => size // ← size\npad(1)`],
		['a function that our own function made', `${MAKER}\nconst open = make()\nopen({ size: 1 })`],
		['what is behind a plain value', `${MAKER}\nexport const size = make()({ size: 1 }) ?? 0`],
		[
			'a function inside an exported function',
			`export const open = () => {\nconst pad = (size?: number) => size // ← size\nreturn pad(1)\n}`,
		],
		[
			'a private method',
			`export class Shop {\nprivate pad(size?: number) { return size } // ← size\nopen() { return this.pad(1) }\n}`,
		],
		[
			'the options of a private method',
			`export class Shop {\nprivate pad(options: { size?: number }) { return options.size } // ← size\nopen() { return this.pad({ size: 1 }) }\n}`,
		],
		[
			'a component',
			`const Chip = ({ label }: { label?: string }) => <i>{label}</i> // ← label\nexport const App = () => <Chip label="a" />`,
		],
	])('%s', (_, source) => expectMarked({ ...published, 'src/shop.tsx': `${source}\nexport {}` }))

	test('unless it is an extension for an editor, which nobody imports', () =>
		expectMarked({
			'package.json': '{ "name": "shop", "files": ["dist"], "engines": { "vscode": "^1.100.0" } }',
			'src/shop.ts': `export const pad = (size?: number) => size // ← size\npad(1)`,
		}))
})

describe('follows an import that leads nowhere', () => {
	const files: Files = {
		'src/ui/banner.tsx': `export const Banner = ({ text }: { text?: string }) => <i>{text}</i> // ← text`,
		'src/ui/chip.tsx': `export const Chip = ({ label }: { label?: string }) => <i>{label}</i> // ← label`,
		'src/app.tsx': `import { Banner } from './ui/banner'\nimport { Chip } from './ui/chip'\nexport const App = () => <><Banner text="a" /><Chip label="a" /></>`,
	}
	const page = (from: string) => ({
		'src/page.tsx': `import { Banner } from '${from}'\nexport const Page = () => <Banner />`,
	})

	test('to a package that is not installed, which says nothing about our own component', () =>
		expectMarked({ ...files, ...page('@vendor/kit/alerts') }))

	test.each([
		['a path from the root of the project', 'ui/banner'],
		['a path with an unknown alias', '@site/ui/banner'],
		['a path with a known style of alias', '@/ui/banner'],
	])('to %s, and stays silent about what it names', async (_, from) => {
		const banner = `export const Banner = ({ text }: { text?: string }) => <i>{text}</i>`

		await expectMarked({ ...files, 'src/ui/banner.tsx': banner, ...page(from) })
	})

	test('through a renamed import', () =>
		expectSilencedBy(
			{ 'src/pad.ts': `export const pad = (size?: number) => size // ← size\npad(1)` },
			{ 'src/page.ts': `import { pad as widen } from '@/pad'\nwiden()` },
		))

	test('through export from', () =>
		expectSilencedBy(
			{ 'src/pad.ts': `export const pad = (size?: number) => size // ← size\npad(1)` },
			{ 'src/index.ts': `export { pad } from '@/pad'` },
		))
})

describe('reads a page with documentation', () => {
	const files = {
		'src/chip.tsx': `export const Chip = ({ label }: { label?: string }) => <i>{label}</i> // ← label`,
		'src/app.tsx': `import { Chip } from './chip'\nexport const App = () => <Chip label="a" />`,
	}

	test('and ignores a name in a sentence', () =>
		expectMarked({ ...files, 'docs/chip.mdx': '# Chips\n\nUse `Chip` or `<Chip />` for a tag.' }))

	test('and stays silent when the page renders the component', () =>
		expectSilencedBy(files, { 'docs/chip.mdx': `import { Chip } from '../src/chip'\n\n<Chip />` }))
})
