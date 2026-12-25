import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { findingsIn, namesOf } from './support/cli.ts'
import { expectMarked, expectSilencedBy, track, withFolder } from './support/workspace.ts'

const CHIP = {
	'src/chip.tsx': `export type ChipProps = { id: string; label?: string } // ← label\nexport const Chip = ({ id, label }: ChipProps) => <i id={id}>{label}</i>\nexport const app = <Chip id="a" label="a" />`,
}

describe('stays silent when a story or a page shows it without', () => {
	test.each<[string, Record<string, string>]>([
		[
			'a story that renders what it is given',
			{
				'src/chip.stories.tsx': `import type { ComponentProps } from 'react'\nimport { Chip } from './chip'\nexport default { component: Chip, args: { id: 'a' } }\nexport const Basic = { render: (args: ComponentProps<typeof Chip>) => <Chip {...args} /> }`,
			},
		],
		[
			'a story that names only the component',
			{
				'src/chip.stories.tsx': `import { Chip } from './chip'\nexport default { component: Chip, args: {} }\nexport const Basic = {}`,
			},
		],
		['a page', { 'src/chip.mdx': `import { Chip } from './chip'\n\n# Chip\n\n<Chip\n  id="a"\n/>` }],
		['a code sample', { 'README.md': '# Chip\n\n```tsx\n<Chip id="a" />\n```' }],
	])('%s', (_, twist) => expectSilencedBy(CHIP, twist))

	test('but not when a text only names it', () => expectMarked({ ...CHIP, 'README.md': '# Chip\n\nUse `Chip` often.' }))
})

describe('stays silent when a comment shows the call without it', () => {
	const files = { 'src/app.ts': `const initials = (name?: string) => name // ← name\ninitials('a')\nexport {}` }

	test.each<[string, string]>([
		[
			'above a variable',
			`/**\n * @example\n * initials()\n */\nconst initials = (name?: string) => name\ninitials('a')\nexport {}`,
		],
		[
			'above a function',
			`/** Use \`initials()\` for nobody. */\nfunction initials(name?: string) { return name }\ninitials('a')\nexport {}`,
		],
	])('%s', (_, code) => expectSilencedBy(files, { 'src/app.ts': code }))

	test('in the markup of a component', () => {
		const chip = `import type { ReactNode } from 'react'\nexport const Chip = ({ label }: { label?: ReactNode }) => <i>{label}</i> // ← label\nexport const app = <Chip label="a" />`
		return expectSilencedBy({ 'src/chip.tsx': chip }, { 'src/chip.tsx': `/**\n * <Chip />\n */\n${chip}` })
	})

	test('but not when the comment passes it', () =>
		expectMarked({ 'src/app.ts': `/** @example initials('a') */\n${files['src/app.ts']}` }))
})

describe('reads the tests that no tsconfig covers', () => {
	const project = {
		'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] }),
		'src/load.ts': `export const load = (id: string, times = 1) => [id, times] // ← times\nload('a', 2)`,
	}

	test('and stays silent when one leaves it out', () =>
		expectSilencedBy(project, { 'test/load.test.ts': `import { load } from '../src/load'\nload('a')` }))

	test('and stays silent when git does not track the one that leaves it out', () => {
		const untracked = {
			'.gitignore': 'node_modules',
			'test/load.test.ts': `import { load } from '../src/load'\nload('a')`,
		}
		return withFolder({ ...project, ...untracked }, async root => {
			track(root, ['package.json', 'tsconfig.json', 'src'])
			expect(await findingsIn(root)).toEqual([])
		})
	})

	test('and reports it again when that one is deleted, before git knows', () => {
		const test = 'test/load.test.ts'
		const tested = { ...project, '.gitignore': 'node_modules', [test]: `import { load } from '../src/load'\nload('a')` }

		return withFolder(tested, async root => {
			track(root, ['.'])
			expect(await findingsIn(root)).toEqual([])
			rmSync(join(root, test))
			expect(namesOf(await findingsIn(root))).toEqual(['src/load.ts:1 times'])
			expect(namesOf(await findingsIn(root, ['--no-cache']))).toEqual(['src/load.ts:1 times'])
		})
	})

	test('and still reports it when they all pass it', () =>
		expectMarked({ ...project, 'test/load.test.ts': `import { load } from '../src/load'\nload('a', 3)` }))
})

describe('stays silent when a test reaches it in a way that TypeScript cannot check', () => {
	test.each<[string, string]>([
		[
			'a cast of an incomplete object',
			`const props = { id: 'a' }\nexport const view = <Chip {...(props as unknown as ChipProps)} />`,
		],
		[
			'a helper that makes a partial object complete',
			`const complete = <T,>(part: Partial<T>): T => part as T\nexport const view = <Chip {...complete<ChipProps>({})} />`,
		],
	])('%s', (_, code) =>
		expectSilencedBy(CHIP, { 'src/chip.test.tsx': `import { Chip, type ChipProps } from './chip'\n${code}` }),
	)

	test('a hook that a test helper calls', () =>
		expectSilencedBy(
			{ 'src/use-shop.ts': `export const useShop = (options: object = {}) => options // ← options\nuseShop({})` },
			{
				'src/use-shop.test.ts': `import { useShop } from './use-shop'\ndeclare const renderHookWithShop: (hook: (props: any) => object) => void\nrenderHookWithShop(useShop)`,
			},
		))

	const agent = {
		'src/agent.ts': `export class Agent {\nprivate load(times?: number) { return times } // ← times\nrun() { return this.load(2) }\n}\nnew Agent().run()`,
	}

	test.each<[string, string]>([
		['a cast to an object with the method', `;(new Agent() as unknown as { load(): number }).load()`],
		['the text of its name', `new Agent()['load']()`],
		['reflection', `Reflect.get(Agent.prototype, 'load').call({})`],
	])('a private method through %s', (_, code) =>
		expectSilencedBy(agent, { 'src/agent.test.ts': `import { Agent } from './agent'\n${code}` }),
	)

	test('but still reports a private method that no test names', () =>
		expectMarked({ ...agent, 'src/agent.test.ts': `import { Agent } from './agent'\nnew Agent().run()` }))
})
