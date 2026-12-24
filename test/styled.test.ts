import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const LIBRARY = `import type { FunctionComponent, ReactNode } from 'react'
type Make<P> = {
	<E = {}>(parts: TemplateStringsArray, ...values: (((props: P & NoInfer<E>) => unknown) | FunctionComponent<any>)[]): FunctionComponent<P & E>
	<E = {}>(style: (props: P & NoInfer<E>) => object): FunctionComponent<P & E>
	attrs(more: Partial<P>): Make<P>
}
type Tag = { id?: string; children?: ReactNode }
declare const styled: (<P>(base: FunctionComponent<P>) => Make<P>) & { (tag: 'div'): Make<Tag>; div: Make<Tag> }
export default styled`

const styled = (code: string, others: Files = {}): Files => ({
	'src/styled.ts': LIBRARY,
	'src/app.tsx': `import styled from './styled'\nimport type { ComponentType } from 'react'\n${code}`,
	...others,
})

const BAR = 'const Bar = styled.div<{ $on?: boolean }>`color: red`'
const CARD = `const Card = ({ label }: { label?: string }) => <i>{label}</i>`
const SHOW = `const Show = ({ as: Tag }: { as: ComponentType<any> }) => <Tag />`

describe('reports a prop of a styled component', () => {
	test.each<[string, string]>([
		['made from a tag', `${BAR} // ← $on\nexport const App = () => <Bar $on={true} />`],
		[
			'made from the name of a tag',
			"const Bar = styled('div')<{ $on?: boolean }>`color: red` // ← $on\nexport const App = () => <Bar $on={true} />",
		],
		[
			'made from a style object',
			`const Bar = styled('div')<{ $on?: boolean }>(({ $on }) => ({ color: $on })) // ← $on\nexport const App = () => <Bar $on={true} />`,
		],
		[
			'that another one builds on',
			`${BAR} // ← $on\nconst Wide = styled(Bar)\`width: 1px\`\nexport const App = () => <><Wide $on={false} /><Bar $on={true} /></>`,
		],
		[
			'that another one selects',
			`${BAR} // ← $on\nconst Box = styled.div\`\${Bar}:hover { color: blue }\`\nexport const App = () => <Box><Bar $on={true} /></Box>`,
		],
		[
			'that is a component of our own',
			`${CARD} // ← label\nconst Wide = styled(Card)\`width: 1px\`\nexport const App = () => <><Wide label="a" /><Card label="b" /></>`,
		],
	])('%s', (_, code) => expectMarked(styled(code)))
})

describe('stays silent about a prop of a styled component', () => {
	const bar = (rest: string) => styled(`${BAR}${rest}\nexport const App = () => <Bar $on={true} />`)
	const card = (rest: string) => styled(`${CARD}${rest}\nexport const App = () => <Card label="a" />`)

	test.each<[string, string]>([
		['that one parent leaves out', `export const Other = () => <Bar />`],
		[
			'that a component built on it leaves out',
			'const Wide = styled(Bar)`width: 1px`\nexport const Other = () => <Wide />',
		],
		['that is passed as a value', `${SHOW}\nexport const Other = () => <Show as={Bar} />`],
		[
			'when a component built on it is passed as a value',
			`${SHOW}\nconst Wide = styled(Bar)\`width: 1px\`\nexport const Other = () => <Show as={Wide} />`,
		],
	])('%s', (_, twist) => expectSilencedBy(bar(' // ← $on'), bar(`\n${twist}`)))

	test.each<[string, string]>([
		[
			'that attrs fills',
			"const Wide = styled(Card).attrs({ label: 'x' })`width: 1px`\nexport const Other = () => <Wide />",
		],
		[
			'that is styled where it is passed on',
			`${SHOW}\nexport const Other = () => <Show as={styled(Card)\`width: 1px\`} />`,
		],
	])('that is our own, %s', (_, twist) => expectSilencedBy(card(' // ← label'), card(`\n${twist}`)))

	test('that a published package exports', () =>
		expectSilencedBy(styled(`export ${BAR} // ← $on\nexport const App = () => <Bar $on={true} />`), {
			'package.json': '{ "name": "shop" }',
		}))
})
