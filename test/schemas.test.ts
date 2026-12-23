import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const flags = ['--schemas']
const typebox = `import { Type, type Static } from '@sinclair/typebox'\nconst Box = Type.Object({\n\twidth: Type.Number(),\n\theight: Type.Optional(Type.Number()), // ← height\n})\nexport const area = (box: Static<typeof Box>) => box.height\narea({ width: 1, height: 2 })`
const zod = `import { z } from 'zod'\nconst Box = z.object({\n\twidth: z.number(),\n\theight: z.number().optional(), // ← height\n})\nexport const area = (box: z.infer<typeof Box>) => box.height\narea({ width: 1, height: 2 })`
const valibot = `import * as v from 'valibot'\nconst Box = v.object({\n\twidth: v.number(),\n\theight: v.optional(v.number()), // ← height\n})\nexport const area = (box: v.InferOutput<typeof Box>) => box.height\narea({ width: 1, height: 2 })`

describe('reports an optional schema property that every object sets', () => {
	test.each<[string, string]>([
		['TypeBox', typebox],
		['Zod', zod],
		['Zod with z.optional', zod.replace('z.number().optional()', 'z.optional(z.number())')],
		['Valibot', valibot],
	])('%s', (_, source) => expectMarked({ 'src/main.ts': source }, flags))
})

describe('stays silent about a schema property', () => {
	test.each<[string, string]>([
		['TypeBox', typebox],
		['Zod', zod],
		['Valibot', valibot],
	])('of %s without --schemas', (_, source) => expectMarked({ 'src/main.ts': source.replace(' // ← height', '') }))

	test.each<[string, Files]>([
		['that one object leaves out', { 'src/more.ts': `import { area } from './main'\narea({ width: 1 })` }],
		['that a test leaves out', { 'src/main.test.ts': `import { area } from './main'\narea({ width: 1 })` }],
		['in a published package', { 'package.json': `{ "name": "boxes" }` }],
	])('%s', (_, twist) => expectSilencedBy({ 'src/main.ts': typebox }, twist, flags))
})
