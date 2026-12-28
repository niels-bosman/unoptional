import { describe, test } from 'bun:test'
import { config, expectMarked, type Files } from './support/workspace.ts'

const ALWAYS_THERE = [`made = 'x'`, `@log() made = 'x'`, `made: string; constructor() { this.made = 'x' }`]

const FILLED_LATER = [
	`made: string`,
	`made!: string`,
	`made: string = JSON.parse('')`,
	`get made(): string { return JSON.parse('') }`,
	`@Input() made = 'x'`,
	`@BelongsTo() made: string`,
	`@HasOne() made: string`,
	`@ManyToOne() made: string`,
	`@OneToOne() made: string`,
]

const programs = (folder: string, fields: string[], use: string): Files =>
	Object.fromEntries(
		fields.map((field, at) => [
			`src/${folder}/${at}.ts`,
			`import { log, BelongsTo, HasOne, Input, ManyToOne, OneToOne } from '../decorators'
class Row { ${field} }
const row = new Row()
type Card = { made?: string }${folder === 'always' ? ' // ← made' : ''}
const show = (card: Card) => card.made ?? 'never'
${use}
export const used = [show, log, BelongsTo, HasOne, Input, ManyToOne, OneToOne]`,
		]),
	)

describe('reports only a field that a class always has', () => {
	test.each([
		['given alone', `show({ made: row.made })`],
		['given alone under its own name', `const { made } = row\nshow({ made })`],
		['taken out in a loop', `for (const { made } of [row]) show({ made })`],
		['taken out by a function', `const read = ({ made }: Row) => show({ made })\nread(row)`],
		['in the whole object', `show(row)`],
		['in a copy', `show({ ...row })`],
		['in a list', `const all = (cards: Card[]) => cards.map(show)\nall([row])`],
		['in a list of copies', `const all = (cards: Card[]) => cards.map(show)\nall([row].map(row => ({ ...row })))`],
		['in a promise', `const later = async (): Promise<Card> => row\nlater().then(show)`],
	])('%s', (_, use) =>
		expectMarked({
			...programs('always', ALWAYS_THERE, use),
			...programs('later', FILLED_LATER, use),
			'src/decorators.ts': `export declare const log: () => any, BelongsTo: () => any, HasOne: () => any, Input: () => any, ManyToOne: () => any, OneToOne: () => any`,
			'tsconfig.json': config({ experimentalDecorators: true, strictPropertyInitialization: false }),
		}),
	)
})
