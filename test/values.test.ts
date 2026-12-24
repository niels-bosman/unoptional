import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const inApp = (source: string) => ({ 'src/app.tsx': `${source}\nexport {}` })

describe('reports the children that every parent passes', () => {
	const CARD = `import type { ReactNode } from 'react'\nconst Card = ({ children }: { children?: ReactNode }) => <i>{children}</i> // ← children`

	test.each<[string, string]>([
		['as text', `<Card>text</Card>`],
		['as an element', `<Card><b /></Card>`],
		['as a value', `<Card>{'text'}</Card>`],
		['as several children', `<Card>\n<b />\n<b />\n</Card>`],
		['as an attribute', `<Card children="text" />`],
	])('%s', (_, card) => expectMarked(inApp(`${CARD}\nexport const App = () => ${card}`)))

	test.each<[string, string]>([
		['no child', `<Card></Card>`],
		['only blank lines', `<Card>\n\n</Card>`],
		['a closed tag', `<Card />`],
		['only a comment', `<Card>{/* nothing */}</Card>`],
		['a child that may be missing', `<Card>{[<b />][0] as ReactNode | undefined}</Card>`],
	])('and stays silent about %s', (_, card) => {
		const app = `export const App = () => <Card>text</Card>`

		return expectSilencedBy(
			inApp(`${CARD}\n${app}`),
			inApp(`${CARD.replace(' // ← children', '')}\n${app}\nexport const Other = () => ${card}`),
		)
	})
})

describe('matches an object with the right member of a union', () => {
	const UNION = `type Row = { kind: 'text'; size?: number } | { kind: 'line'; size?: string }`

	test('and reports a field in one member', () =>
		expectMarked(
			inApp(
				`type Row =\n| { kind: 'text'; size?: number } // ← size\n| { kind: 'line'; wide: boolean }\nexport const rows: Row[] = [{ kind: 'text', size: 1 }, { kind: 'line', wide: true }]`,
			),
		))

	test('and keeps members with the same field apart', () =>
		expectMarked(
			inApp(
				`type Row =\n| { kind: 'text'; size?: number } // ← size\n| { kind: 'line'; size?: string }\nexport const rows: Row[] = [{ kind: 'text', size: 1 }, { kind: 'line' }]`,
			),
		))

	test('and stays silent when the same member lacks it', () =>
		expectSilencedBy(
			inApp(
				`${UNION.replace('string', 'number')} // ← size, size\nexport const rows: Row[] = [{ kind: 'text', size: 1 }, { kind: 'line', size: 1 }]`,
			),
			inApp(`${UNION}\nexport const rows: Row[] = [{ kind: 'text', size: 1 }, { kind: 'text' }, { kind: 'line' }]`),
		))

	test('and stays silent when an object that lacks it can be either', () => {
		const rows = `${UNION.replace('string', 'number')} // ← size, size\nexport const rows: Row[] = [{ kind: 'text', size: 1 }, { kind: 'line', size: 1 }]`
		const make = `export const make = (kind: 'text' | 'line'): Row => ({ kind })`
		return expectSilencedBy(inApp(rows), inApp(`${rows}\n${make}`))
	})
})

describe('reports a method that every object has', () => {
	const SHOP = `interface Shop { name: string; close?(): void }`

	test('in an interface', () =>
		expectMarked(inApp(`${SHOP} // ← close\nexport const shop: Shop = { name: 'a', close() {} }`)))

	test('and stays silent when one object lacks it', () =>
		expectSilencedBy(
			inApp(`${SHOP} // ← close\nexport const shop: Shop = { name: 'a', close() {} }`),
			inApp(`${SHOP}\nexport const shops: Shop[] = [{ name: 'a', close() {} }, { name: 'b' }]`),
		))
})

describe('follows the members of a class that others cannot call', () => {
	test.each<[string, string]>([
		[
			'a private method',
			`class Shop {\nprivate pad(size?: number) { return size } // ← size\nopen() { return this.pad(1) }\n}`,
		],
		[
			'a private arrow function',
			`class Shop {\nprivate pad = (size?: number) => size // ← size\nopen() { return this.pad(1) }\n}`,
		],
		['a # method', `class Shop {\n#pad(size?: number) { return size } // ← size\nopen() { return this.#pad(1) }\n}`],
		['a # arrow function', `class Shop {\n#pad = (size?: number) => size // ← size\nopen() { return this.#pad(1) }\n}`],
		[
			'a protected method',
			`class Shop {\nprotected pad(size?: number) { return size } // ← size\nopen() { return this.pad(1) }\n}`,
		],
		[
			'a protected method that a subclass calls',
			`class Shop {\nprotected pad(size?: number) { return size } // ← size\n}\nclass Store extends Shop { open() { return this.pad(1) } }\nnew Store().open()`,
		],
	])('%s', (_, source) => expectMarked(inApp(`${source}\nnew Shop()`)))

	const files = inApp(
		`class Shop {\nprotected pad(size?: number) { return size } // ← size\nopen() { return this.pad(1) }\n}\nnew Shop().open()`,
	)
	const shop = (rest: string) =>
		inApp(
			`class Shop {\nprotected pad(size?: number) { return size }\nopen() { return this.pad(1) }\n}\nnew Shop().open()\n${rest}`,
		)

	test.each<[string, string]>([
		['a subclass leaves it out', `class Store extends Shop { shut() { return this.pad() } }\nnew Store().shut()`],
		[
			'a subclass passes the method on',
			`class Store extends Shop { shut() { return [1].map(this.pad) } }\nnew Store().shut()`,
		],
		[
			'a subclass calls the original without it',
			`class Store extends Shop { protected override pad(size?: number) { return super.pad() ?? size } }\nnew Store()`,
		],
	])('and stays silent when %s', (_, rest) => expectSilencedBy(files, shop(rest)))
})

describe('reads the value of an object', () => {
	const BOX = `type Box = { height?: number }`
	const good = `export const good: Box = { height: 1 }`

	test.each<[string, string]>([
		['a branch', `export const make = (on: boolean): Box => on ? { height: 1 } : { height: 2 }`],
		['a list that grows', `const boxes: Box[] = []\nboxes.push({ height: 1 })`],
		['a readonly type', `export const box: Readonly<Box> = { height: 1 }`],
		['a promise', `export const load = async (): Promise<Box> => ({ height: 1 })`],
		['a record', `export const boxes: Record<string, Box> = { a: { height: 1 }, b: { height: 2 } }`],
	])('and reports what %s supplies', (_, code) => expectMarked(inApp(`${BOX} // ← height\n${code}`)))

	test.each<[string, string]>([
		['a branch lacks', `export const make = (on: boolean): Box => on ? { height: 1 } : {}`],
		['a list gets an object without', `const boxes: Box[] = []\nboxes.push({})`],
		['a computed key may miss', `const key = 'height' as string\nexport const box: Box = { [key]: 1 }`],
		['a getter may leave undefined', `export const box: Box = { get height(): number | undefined { return } }`],
		['a later spread may take away', `export const make = (part: Partial<Box>): Box => ({ height: 1, ...part })`],
		['a function deletes', `export const drop = (box: Box) => { delete box.height }`],
		['a looser type deletes', `const loose: Partial<Box> = good\ndelete loose.height`],
		['a cast deletes', `for (const key of Object.keys(good)) delete (good as any)[key]`],
		['Reflect deletes', `Reflect.deleteProperty(good, 'height')`],
		['a looser type overwrites', `const loose: Partial<Box> = good\nloose.height = undefined`],
		['an asserted value overwrites', `export const grow = (height?: number) => { good.height = height! }`],
		['Object.assign overwrites', `Object.assign(good, { height: undefined })`],
		[
			'Object.assign may overwrite',
			`export const grow = (part: { height?: number; wide?: boolean }) => Object.assign(good, part)`,
		],
	])('and stays silent about what %s', (_, code) =>
		expectSilencedBy(inApp(`${BOX} // ← height\n${good}`), inApp(`${BOX}\n${good}\n${code}`)),
	)

	test.each<[string, string]>([
		['Object.assign adds something else', `export const mark = (name: string) => Object.assign(good, { name })`],
		['Object.assign writes a new value', `export const grow = (height: number) => Object.assign(good, { height })`],
		[
			'a whole box is deleted',
			`const boxes: Record<string, Box> = { good }\nexport const drop = (key: string) => { delete boxes[key] }`,
		],
	])('and still reports it when %s', (_, code) => expectMarked(inApp(`${BOX} // ← height\n${good}\n${code}`)))
})

describe('stays silent about a mark that says the value must stay away', () => {
	const card = (never: string) =>
		`type Props = { href: string; onClick?: ${never} } | { href?: never; onClick: () => void }\nconst Card = (props: Props) => <a href={props.href} onClick={props.onClick} />`

	test.each(['undefined', 'never'])('?: %s', never =>
		expectSilencedBy(
			inApp(
				`${card('() => void').replace('\n', ' // ← onClick\n')}\nexport const App = () => <><Card href="a" onClick={() => {}} /><Card onClick={() => {}} /></>`,
			),
			inApp(`${card(never)}\nexport const App = () => <><Card href="a" /><Card onClick={() => {}} /></>`),
		),
	)

	test('and about the props of any element that is passed in', () =>
		expectSilencedBy(
			inApp(
				`type Props = { style?: object } // ← style\nconst Box = ({ style }: Props) => <i style={style} />\nexport const App = () => <Box style={{}} />`,
			),
			inApp(
				`import { cloneElement, type ReactElement } from 'react'\nconst Box = ({ children }: { children: ReactElement<{ style?: object }> }) => cloneElement(children, { style: {} })\nexport const App = () => <Box><i /></Box>`,
			),
		))
})

describe('does not count a default as a caller', () => {
	const load = (call: string, mark: string) =>
		inApp(`type Options = { on?: boolean }${mark}\nconst load = ({ on }: Options = { on: true }) => on\n${call}`)

	test('that only the function itself supplies', () =>
		expectSilencedBy(load('load({ on: true })\nload()', ' // ← on'), load('load()', '')))
})
