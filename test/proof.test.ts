import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy } from './support/workspace.ts'

const app = (code: string) => ({ 'src/app.tsx': `import { pick } from './pick'\n${code}` })
const pick = (parameter: string) => ({ 'src/pick.ts': `export const pick = (${parameter}) => id // ← id` })
const OPTIONAL = { ...pick('id?: string'), ...app(`pick('a')`) }
const NULLABLE = { ...pick('id: string | null'), ...app(`pick('a')`) }
const DEFAULT = { ...pick(`id = 'a'`), ...app(`pick('b')`) }
const SHOP = `type Shop = { id: string; meta: { id: string } }\ndeclare const shop: Shop`

const HIDDEN: Array<[string, string]> = [
	['any', `declare const loose: any\npick(loose)`],
	['a field of any', `declare const loose: any\npick(loose.id)`],
	['a field taken out of any', `declare const loose: any\nconst { id } = loose as { id: string }\npick(id)`],
	['a needless ?.', `${SHOP}\npick(shop?.id)`],
	['a needless ?. further back', `${SHOP}\nconst found = shop.meta?.id\npick(found)`],
	['a ! in the call', `declare const shop: { id?: string }\npick(shop.id!)`],
	['a ! further back', `declare const shop: { id?: string }\nconst found = shop.id!\npick(found)`],
	['a ! in a method', `class Tab { shop: { id?: string } = {}; id() { return this.shop.id! } }\npick(new Tab().id())`],
	['a fallback to undefined that the type calls needless', `${SHOP}\npick(shop.id ?? undefined)`],
	['a cast from a value that can be undefined', `declare const id: string | undefined\npick(id as string)`],
	[
		'a cast around a fallback to undefined',
		`const found = (new URLSearchParams('').get('id') || undefined) as string\npick(found)`,
	],
	['a cast of an object that is still empty', `${SHOP}\nconst store = { shop: {} as Shop }\npick(store.shop.id)`],
	['a name that a record may lack', `declare const ids: Record<string, string>\npick(ids['a'] as string)`],
	[
		'an environment variable that the project calls always set',
		`declare global { namespace NodeJS { interface ProcessEnv { ID: string } } }\ndeclare const process: { env: NodeJS.ProcessEnv }\npick(process.env.ID)`,
	],
	[
		'an environment variable taken out by name',
		`interface ImportMetaEnv { ID: string }\ndeclare const env: ImportMetaEnv\nconst { ID } = env\npick(ID)`,
	],
	[
		'a variable that is filled later with any',
		`declare const load: () => any\nexport const run = () => { let id = ''; id = load().id; pick(id) }`,
	],
	[
		'a memo that hides it',
		`declare const useMemo: <T>(make: () => T) => T\ndeclare const shop: { id?: string }\nconst id = useMemo<string>(() => shop.id!)\npick(id)`,
	],
	[
		'a pick by a list of names',
		`declare const _: { pick: <T extends object, K extends keyof T>(from: T, ...names: K[][]) => Pick<T, K> }\ndeclare const names: Array<'id' | 'meta'>\n${SHOP}\nconst { id } = _.pick(shop, names)\npick(id)`,
	],
	['our own function with a needless ?.', `${SHOP}\nconst read = (shop: Shop) => shop.meta?.id\npick(read(shop))`],
	[
		'a method of a base class that takes any',
		`abstract class Action { abstract run(...given: any[]): void }\nexport class Open extends Action { run(id: string) { pick(id) } }`,
	],
	[
		'a method of a base class that takes unknown',
		`abstract class Action { abstract run(...given: unknown[]): void }\nexport class Open extends Action { run(id: string) { pick(id) } }`,
	],
	[
		'a callback that takes any',
		`declare const on: (run: (...given: any[]) => void) => void\non((id: string) => pick(id))`,
	],
]

describe('stays silent when the type hides that the value can be missing', () => {
	test.each(HIDDEN)('through %s', (_, code) => expectSilencedBy(OPTIONAL, app(code)))

	test.each(HIDDEN)('and keeps the default, through %s', (_, code) => expectSilencedBy(DEFAULT, app(code)))

	test.each(HIDDEN)('and keeps null, through the same for null as %s', (_, code) => {
		const withNull = code.replaceAll('undefined', 'null').replaceAll('id?: string', 'id: string | null')

		return expectSilencedBy(NULLABLE, app(withNull))
	})
})

describe('follows a value back through the code that passes it on', () => {
	const chain = (view: string, given: string) => ({
		'src/chip.tsx': `const Chip = ({ kind }: { kind?: string }) => <i>{kind}</i>${given === `'a'` ? ' // ← kind' : ''}\n${view}\nexport const Page = ({ found }: { found: any }) => <List kind={${given}} />\nexport const page = <Page found={1} />`,
	})

	test.each<[string, string]>([
		['a component', `const List = ({ kind }: { kind: string }) => <Chip kind={kind} />`],
		['a readonly type', `const List = ({ kind }: Readonly<{ kind: string }>) => <Chip kind={kind} />`],
		['a component that does not unpack it', `const List = (props: { kind: string }) => <Chip kind={props.kind} />`],
		['a spread', `const List = (props: { kind: string }) => <Chip {...props} />`],
		[
			'two components',
			`const Row = ({ kind }: { kind: string }) => <Chip kind={kind} />\nconst List = ({ kind }: { kind: string }) => <Row kind={kind} />`,
		],
		[
			'many components',
			`${Array.from({ length: 9 }, (_, at) => `const Row${at} = ({ kind }: { kind: string }) => <${at === 0 ? 'Chip' : `Row${at - 1}`} kind={kind} />`).join('\n')}\nconst List = ({ kind }: { kind: string }) => <Row8 kind={kind} />`,
		],
		[
			'a function',
			`const show = (kind: string) => <Chip kind={kind} />\nconst List = ({ kind }: { kind: string }) => show(kind)`,
		],
	])('and stays silent when any comes in through %s', (_, view) =>
		expectSilencedBy(chain(view, `'a'`), chain(view, `found.kind`)),
	)

	test('and still reports it when a fallback catches the missing value on the way', () =>
		expectMarked({
			'src/chip.tsx': `const Chip = ({ kind }: { kind?: string }) => <i>{kind}</i> // ← kind\nconst List = ({ kind = 'b' }: { kind?: string }) => <Chip kind={kind} />\nexport const page = <><List kind="a" /><List /></>`,
		}))
})

describe('stays silent about a value that is only said to be there', () => {
	const read = `type Shop = { id: string }\nconst read = () => JSON.parse('{}') as Shop`
	const claimed: Array<[string, string]> = [
		['data that our own function parses', `${read}\nconst { id } = read()\npick(id)`],
		['a variable that is only said to have a value', `let id!: string\npick(id)`],
		['a field that is only said to have a value', `class Shop { id!: string }\npick(new Shop().id)`],
		['a field that is only declared', `class Shop { declare id: string }\npick(new Shop().id)`],
	]

	test.each(claimed)('and keeps the ? for %s', (_, code) => expectSilencedBy(OPTIONAL, app(code)))

	test.each(claimed)('and keeps the default for %s', (_, code) => expectSilencedBy(DEFAULT, app(code)))
})

describe('asks for more proof before it takes a default away, because that changes what the code does', () => {
	const log = (parameter: string, type = `export type Log = { id: string }`) => ({
		...pick(parameter),
		...app(`${type}\nexport const show = (log: Log) => pick(log.id)\nshow({ id: 'a' })`),
	})
	const unset = {
		'src/app.test.ts': `import { show, type Log } from './app'\nconst make = (part: Partial<Log>): Log => ({ id: 'a', ...part })\nshow(make({ id: undefined }))`,
	}

	test('and keeps it for a field that a test leaves undefined', () => expectSilencedBy(log(`id = 'a'`), unset))

	test('and keeps it for a field of a schema that a test leaves undefined', () => {
		const schema = `const schema = { id: String }\nexport type Log = { [Name in keyof typeof schema]: string }`
		return expectSilencedBy(log(`id = 'a'`, schema), unset)
	})

	test('and still reports the ? for a field that a test leaves undefined', () =>
		expectMarked({ ...log('id?: string'), ...unset }))

	const MOCK = `const mock = <T,>(): new () => T => (function () {}) as any`
	const standIns: Array<[string, string]> = [
		['a cast', `show({} as Log)`],
		['a cast through unknown', `const log: unknown = {}\nshow(log as Log)`],
		['a helper that takes a part', `const part = <T,>(of: Partial<T>): T => of as T\nshow(part<Log>({}))`],
		['a class made by a mock', `${MOCK}\nshow(new (class extends mock<Log>() {})())`],
	]
	const standIn = (code: string) => ({ 'src/app.test.ts': `import { show, type Log } from './app'\n${code}` })

	test.each(standIns)('and keeps it when a test leaves the field out through %s', (_, code) =>
		expectSilencedBy(log(`id = 'a'`), standIn(code)),
	)

	test.each(standIns)('and still reports the ? when a test leaves the field out through %s', (_, code) =>
		expectMarked({ ...log('id?: string'), ...standIn(code) }),
	)

	const turns = (second: string) => ({
		'src/app.ts': `const one = (id = 'a') => id // ← id\nconst two = (id = 'b') => id // ← id\nconst read = (text: string): string => JSON.parse(text)\nconst first = (text: string): string => text ? second(text) : read(text)\nconst second = (text: string): string => ${second}\none('c')\ntwo(second('d'))\nexport const all = [first]`,
	})

	test('and keeps it for functions that call each other, whichever is asked first', () =>
		expectSilencedBy(turns('text'), {
			'src/app.ts': turns(`text.length > 2 ? first(text) : text`)['src/app.ts'].replace(`one('c')`, `one(first('c'))`),
		}))

	test('and tries the type that takes its place', () =>
		expectSilencedBy(
			{
				'src/errors.ts': `export const NotFound = (text = 'a') => ({ text }) // ← text\nexport const Denied = (text = 'b') => ({ text })\nNotFound('c')\nDenied()`,
			},
			{
				'src/errors.test.ts': `import * as errors from './errors'\nconst all = [{ make: errors.NotFound }, { make: errors.Denied }]\nall.forEach(({ make }) => { make() })`,
			},
		))
})
