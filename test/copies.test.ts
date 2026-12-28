import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const inApp = (source: string) => ({ 'src/app.tsx': `${source}\nexport {}` })

describe('a value copied from the optional itself is no reason to keep it', () => {
	const BOX = `type Box = { width: number; height?: number } // ← height\nconst good: Box = { width: 1, height: 1 }`

	test.each<[string, string]>([
		['a spread', `const widen = (box: Box): Box => ({ ...box, width: 2 })\nwiden(good)`],
		['a property', `const widen = (box: Box): Box => ({ width: 2, height: box.height })\nwiden(good)`],
		['a destructured parameter', `const widen = ({ height }: Box): Box => ({ width: 2, height })\nwiden(good)`],
		[
			'a destructured variable under another name',
			`const widen = (box: Box): Box => { const { height: size } = box; return { width: 2, height: size } }\nwiden(good)`,
		],
		[
			'a spread with nothing to add',
			`const widen = (box: Box, more?: { width: number }): Box => ({ ...box, ...(more ?? {}) })\nwiden(good)`,
		],
	])('in %s', (_, copy) => expectMarked(inApp(`${BOX}\n${copy}`)))

	test.each<[string, string]>([
		[
			'an argument',
			`const walk = (steps: number, depth?: number): unknown => (steps ? walk(steps - 1, depth) : depth) // ← depth\nwalk(3, 1)`,
		],
		[
			'a prop',
			`const Tree = ({ steps, level }: { steps: number; level?: number }) => // ← level\nsteps ? <Tree steps={steps - 1} level={level} /> : <i>{level}</i>\nexport const App = () => <Tree steps={2} level={1} />`,
		],
		[
			'a spread of props',
			`const Tree = (props: { steps: number; level?: number }) => // ← level\nprops.steps ? <Tree {...props} steps={0} /> : <i>{props.level}</i>\nexport const App = () => <Tree steps={2} level={1} />`,
		],
	])('in %s of a function that calls itself', (_, source) => expectMarked(inApp(source)))
})

describe('stays silent when a copy can lose the value', () => {
	const box = (rest: string, mark = '') =>
		inApp(`type Box = { height?: number; depth?: number }${mark}\nconst good: Box = { height: 1, depth: 1 }\n${rest}`)

	test.each<[string, string]>([
		[
			'a Partial',
			`const grow = (part: Partial<Box>): Box => ({ ...good, ...part })\ngrow({ height: undefined, depth: undefined })`,
		],
		[
			'an optional chain',
			`const copy = (box: Box | null): Box => ({ height: box?.height, depth: box?.depth })\ncopy(null)`,
		],
		['another optional', `const turn = (box: Box): Box => ({ height: box.depth, depth: box.height })\nturn(good)`],
		['a source without it', `const copy = (box: Box): Box => ({ ...box })\ncopy({})`],
		['a spare that lacks it', `const copy = (box: Box): Box => ({ ...(box ?? {}) })\ncopy(good)`],
		['a spare for an object without a type', `const copy = (box: Box) => ({ ...(box || {}), id: 1 })\ncopy(good)`],
	])('through %s', (_, copy) => expectSilencedBy(box('', ' // ← depth, height'), box(copy)))

	test.each<[string, string]>([
		['where it hands it on', '({ ...box, height: 2 })'],
		['in a variable', '{ const wide = { ...box, height: 2 }; return wide }'],
	])('because the only code that sets it changes a value that comes from elsewhere, %s', (_, copy) => {
		const source = (rest: string, mark = '') =>
			inApp(
				`type Box = { width: number; height?: number }${mark}\nconst use = (run: (box: Box) => unknown) => run\nconst widen = (box: Box): Box => ${copy}\nuse(widen)\n${rest}`,
			)
		return expectSilencedBy(source(`widen({ width: 1, height: 1 })`, ' // ← height'), source(''))
	})

	test('because nothing else supplies it', () =>
		expectMarked(
			inApp(
				`type Box = { width: number; height?: number }\nexport const widen = (box: Box): Box => ({ ...box, width: 2 })`,
			),
		))
})
