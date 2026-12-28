import { test } from 'bun:test'
import { expectMarked } from './support/workspace.ts'

const LONGEST = 10_000

const repeat = (times: number, line: (at: number) => string) => Array.from({ length: times }, (_, at) => line(at))

test(
	'asks only once where a value comes from, when hundreds of types get it',
	() =>
		expectMarked({
			'src/main.ts': [
				'type Place = { line: number }',
				...repeat(400, at => `type Node${at} = { kind: ${at}; place?: Place } // ← place`),
				'let place: Place = { line: 1 }',
				'let next: Place = { line: 2 }',
				'export const read = () => {',
				...repeat(300, () => 'place = next; next = place'),
				'}',
				`export const move = (node: ${repeat(400, at => `Node${at}`).join(' | ')}) => { node.place = place }`,
				...repeat(400, at => `move({ kind: ${at}, place: { line: 1 } })`),
			].join('\n'),
		}),
	LONGEST,
)
