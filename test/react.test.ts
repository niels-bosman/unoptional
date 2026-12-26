import { describe, expect, test } from 'bun:test'
import { check, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

describe('reports a prop that every parent passes', () => {
	test.each<[string, string]>([
		[
			'a named props type',
			`type Props = { label?: string } // ← label\nconst Chip = ({ label }: Props) => <i>{label}</i>\nexport const App = () => <Chip label="a" />`,
		],
		[
			'an inline props type',
			`const Chip = ({ label }: { label?: string }) => <i>{label}</i> // ← label\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a default value',
			`const Chip = ({ label = 'x' }: { label?: string }) => <i>{label}</i> // ← label\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a boolean without a value',
			`const Chip = ({ wide }: { wide?: boolean }) => <i hidden={wide} /> // ← wide\nexport const App = () => <Chip wide />`,
		],
		[
			'a component with FC',
			`import type { FC } from 'react'\ntype Props = { label?: string } // ← label\nconst Chip: FC<Props> = ({ label }) => <i>{label}</i>\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a memo component',
			`import { memo } from 'react'\ntype Props = { label?: string } // ← label\nconst Chip = memo(({ label }: Props) => <i>{label}</i>)\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a memo around a named component',
			`import { memo } from 'react'\ntype Props = { label?: string } // ← label\nconst Base = ({ label }: Props) => <i>{label}</i>\nconst Chip = memo(Base)\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a component that forwards a ref',
			`import { forwardRef } from 'react'\ntype Props = { label?: string } // ← label\nconst Chip = forwardRef<HTMLElement, Props>(({ label }, ref) => <i ref={ref}>{label}</i>)\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a memo component behind a cast',
			`import { memo } from 'react'\ntype Props = { label?: string } // ← label\nconst Base = ({ label }: Props) => <i>{label}</i>\nconst Chip = memo(Base) as typeof Base\nexport const App = () => <Chip label="a" />`,
		],
		[
			'a component next to children of any kind',
			`import type { FC, ReactNode } from 'react'\ntype Props = { label?: string; children: ReactNode } // ← label\nconst Chip = ({ label, children }: Props) => <i title={label}>{children}</i>\nconst show = (Tag: FC<Props>) => <Tag label="a">b</Tag>\nexport const App = () => <>{show(props => <Chip {...props} />)}<Chip label="a">b</Chip></>`,
		],
		[
			'a component behind ComponentType',
			`import type { ComponentType } from 'react'\ntype Props = { label?: string } // ← label\nconst chips: Record<string, ComponentType<Props>> = {}\nexport const App = () => { const Chip = chips.a!; return <Chip label="a" /> }`,
		],
		[
			'a spread that has the prop',
			`const Chip = ({ label }: { label?: string }) => <i>{label}</i> // ← label\nconst shared = { label: 'a' }\nexport const App = () => <Chip {...shared} />`,
		],
	])('%s', (_, source) => expectMarked({ 'src/app.tsx': source }))

	test('and calls it a prop', async () => {
		const { findings } = await check({
			'src/app.tsx': `const Chip = ({ label }: { label?: string }) => <i>{label}</i>\nexport const App = () => <><Chip label="a" /><Chip label="b" /></>`,
		})

		expect(findings).toMatchObject([{ kind: 'prop', name: 'label', callers: 2, line: 1 }])
	})
})

describe('stays silent about a prop', () => {
	const files: Files = {
		'src/chip.tsx': `export type Props = { label?: string } // ← label\nexport const Chip = ({ label }: Props) => <i>{label}</i>`,
		'src/app.tsx': `import { Chip } from './chip'\nexport const App = () => <Chip label="a" />`,
	}
	const more = (code: string): Files => ({ 'src/more.tsx': `import { Chip } from './chip'\n${code}` })

	test.each<[string, Files]>([
		['that one parent leaves out', more(`export const Other = () => <Chip />`)],
		[
			'that one parent may leave undefined',
			more(`export const Other = ({ label }: { label?: string }) => <Chip label={label} />`),
		],
		['that a spread leaves out', more(`const shared = {}\nexport const Other = () => <Chip {...shared} />`)],
		[
			'that a spread of any may leave out',
			more(`declare const shared: any\nexport const Other = () => <Chip {...shared} />`),
		],
		[
			'of a component passed to a router',
			more(
				`import type { ComponentType } from 'react'\ndeclare const Route: (props: { component: ComponentType<any> }) => null\nexport const Other = () => <Route component={Chip} />`,
			),
		],
		['of a component stored in an object', more(`export const pages = { chip: Chip }`)],
		[
			'of a component that is created by hand',
			more(`import { createElement } from 'react'\nexport const other = createElement(Chip)`),
		],
		[
			'of a memo component stored in an object',
			more(`import { memo } from 'react'\nconst Fast = memo(Chip)\nexport const pages = { chip: Fast }`),
		],
		[
			'of a memo component that is made where it is stored',
			more(`import { memo } from 'react'\nexport const pages = { chip: memo(Chip) }`),
		],
		[
			'of a component that loads lazily',
			more(
				`import { lazy } from 'react'\nexport const Page = lazy(async () => ({ default: (await import('./chip')).Chip }))\nexport { Chip }`,
			),
		],
		[
			'when the props also come from JSON',
			{
				'src/more.tsx': `import type { Props } from './chip'\nexport const load = (text: string): Props => JSON.parse(text)`,
			},
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))

	test('that cloneElement takes away', () => {
		const wrap = (props: string, open = '', close = '') => ({
			'src/chip.tsx': `import { cloneElement, type ReactElement } from 'react'\nconst Chip = ({ label }: { label?: string }) => <i>{label}</i> // ← label\nconst Wrap = ({ children }: { children: ReactElement<any> }) => cloneElement(children, ${props})\nexport const App = () => <Wrap>${open}<Chip label="a" />${close}</Wrap>`,
		})

		return Promise.all([
			...[`{ label: 'b' }`, '{ size: undefined }'].map(props =>
				expectSilencedBy(wrap(props), wrap('{ label: undefined }')),
			),
			expectMarked(wrap('{ label: undefined }', '<b>', '</b>')),
		])
	})

	test('of a page that nothing renders', () =>
		expectMarked({
			'src/page.tsx': `type Props = { label?: string }\nexport default function Page({ label }: Props) { return <i>{label}</i> }`,
		}))
})
