import { describe, expect, test } from 'bun:test'
import { fixAndExpectNothingLeft } from './support/fix.ts'
import { config } from './support/workspace.ts'

const BOX = `type Box = { label: string }\nconst box: Box = { label: 'a' }\n`

const expectFixed = async (before: string, after: string) => {
	const { errors, fixed, output } = await fixAndExpectNothingLeft({ 'src/main.tsx': `${before}\nexport {}` })

	expect(fixed).toEqual({ 'src/main.tsx': `${after}\nexport {}` })
	expect(output).toMatch(/✔ Removed \d+ useless checks?\./)
	expect(output).not.toContain('⚠')
	expect(errors).toBe('')
}

describe('removes what a new required value makes useless', () => {
	test.each<[string, string, string]>([
		['a fallback', `const f = (a?: string) => a ?? 'b'\nf('')`, `const f = (a: string) => a\nf('')`],
		[
			'a fallback that would run something',
			`declare const load: () => string\nconst f = (a?: string) => [(a ?? load()).length]\nf('')`,
			`declare const load: () => string\nconst f = (a: string) => [a.length]\nf('')`,
		],
		[
			'a fallback of a field',
			`type Given = { a?: number }\nconst f = (given: Given) => (given.a ?? 1) + 1\nf({ a: 0 })`,
			`type Given = { a: number }\nconst f = (given: Given) => given.a + 1\nf({ a: 0 })`,
		],
		[
			'?. in all its forms',
			`type Given = { a: number[]; run: (a: number) => void }\nconst f = (given?: Given, run?: () => void) => {\n\trun?.()\n\tgiven?.run(1)\n\treturn given?.['a'].length\n}\nf({ a: [], run: () => {} }, () => {})`,
			`type Given = { a: number[]; run: (a: number) => void }\nconst f = (given: Given, run: () => void) => {\n\trun()\n\tgiven.run(1)\n\treturn given['a'].length\n}\nf({ a: [], run: () => {} }, () => {})`,
		],
		[
			'a default while unpacking',
			`const f = ({ a = 1, b }: { a?: number; b: number }) => a + b\nf({ a: 1, b: 2 })`,
			`const f = ({ a, b }: { a: number; b: number }) => a + b\nf({ a: 1, b: 2 })`,
		],
		[
			'null checks in all their forms',
			`const f = (a?: string, b?: string, c?: string, d?: string) => {\n\tif (a === undefined) return 1\n\tif (typeof b === 'undefined') return 2\n\tif (undefined == c) return 3\n\treturn d != null ? 4 : 5\n}\nf('', '', '', '')`,
			`const f = (a: string, b: string, c: string, d: string) => {\n\treturn 4\n}\nf('', '', '', '')`,
		],
		[
			'a check for null that nobody passes',
			`const f = (a: string | null) => {\n\tif (a === null) {\n\t\treturn ''\n\t}\n\n\treturn a\n}\nf('')`,
			`const f = (a: string) => {\n\treturn a\n}\nf('')`,
		],
		[
			'truthiness checks of an object',
			`${BOX}const f = (a?: Box) => {\n\tif (!a) throw new Error('no box')\n\n\treturn [a && a.label, a ? 1 : 2, a || box]\n}\nf(box)`,
			`${BOX}const f = (a: Box) => {\n\treturn [a.label, 1, a]\n}\nf(box)`,
		],
		[
			'a truthiness check of names that are never empty',
			`const f = (a?: 'x' | 'y', b?: 1 | 2) => [a || 'x', b ? 1 : 2]\nf('y', 1)`,
			`const f = (a: 'x' | 'y', b: 1 | 2) => [a, 1]\nf('y', 1)`,
		],
		[
			'one part of a condition',
			`${BOX}const f = (a?: Box, b = 0) => {\n\tif (a && a.label === '') return 1\n\tif (!a || b > 1) return 2\n\treturn 3\n}\nf(box)\nf(box, 2)`,
			`${BOX}const f = (a: Box, b = 0) => {\n\tif (a.label === '') return 1\n\tif (b > 1) return 2\n\treturn 3\n}\nf(box)\nf(box, 2)`,
		],
		[
			'an element behind &&',
			`${BOX}const F = ({ a }: { a?: Box }) => (\n\t<p>\n\t\t{a && (\n\t\t\t<b>\n\t\t\t\t{a.label}\n\t\t\t</b>\n\t\t)}\n\t</p>\n)\nexport const g = <F a={box} />`,
			`${BOX}const F = ({ a }: { a: Box }) => (\n\t<p>\n\t\t<b>\n\t\t\t{a.label}\n\t\t</b>\n\t</p>\n)\nexport const g = <F a={box} />`,
		],
		[
			'what only shows after another fix',
			`const inner = (a?: string) => a ?? 'b'\nconst outer = (a?: string) => inner(a)\nouter('')`,
			`const inner = (a: string) => a\nconst outer = (a: string) => inner(a)\nouter('')`,
		],
	])('%s', async (_, before, after) => {
		await expectFixed(before, after)
	})
})

describe('keeps the code that stays as it was', () => {
	test.each<[string, string, string]>([
		[
			'the body of an if, one step to the left',
			`const f = (a?: string) => {\n\tif (a !== undefined) {\n\t\tconst b = \`\n\t\t\${a}\n\t\t\`\n\n\t\tif (b) {\n\t\t\tconsole.log(b) // b\n\t\t}\n\t}\n}\nf('')`,
			`const f = (a: string) => {\n\tconst b = \`\n\t\t\${a}\n\t\t\`\n\n\tif (b) {\n\t\tconsole.log(b) // b\n\t}\n}\nf('')`,
		],
		[
			'the body of an else',
			`const f = (a?: string) => {\n\tif (a === undefined) {\n\t\tconsole.log(1)\n\t} else {\n\t\tconsole.log(a)\n\t}\n}\nf('')`,
			`const f = (a: string) => {\n\tconsole.log(a)\n}\nf('')`,
		],
		[
			'the other branches',
			`const f = (b: number, a?: string) => {\n\tif (b === 1) {\n\t\tconsole.log(1)\n\t} else if (a === undefined) {\n\t\tconsole.log(2)\n\t} else {\n\t\tconsole.log(a)\n\t}\n}\nf(1, '')`,
			`const f = (b: number, a: string) => {\n\tif (b === 1) {\n\t\tconsole.log(1)\n\t} else {\n\t\tconsole.log(a)\n\t}\n}\nf(1, '')`,
		],
		[
			'the lines around a check',
			`const f = (a?: string) => {\n\tconst b = 1\n\n\tif (a === undefined) {\n\t\treturn b\n\t}\n\n\treturn a\n}\nf('')`,
			`const f = (a: string) => {\n\tconst b = 1\n\n\treturn a\n}\nf('')`,
		],
		[
			'the lines of a branch after a question mark or a colon',
			`const f = (a?: string) =>\n\ta === undefined\n\t\t? null\n\t\t: [\n\t\t\t\ta,\n\t\t\t]\nconst g = (a?: string) =>\n  a !== undefined\n    ? [\n        a,\n      ]\n    : null\nf('')\ng('')`,
			`const f = (a: string) =>\n\t[\n\t\ta,\n\t]\nconst g = (a: string) =>\n  [\n    a,\n  ]\nf('')\ng('')`,
		],
	])('%s', async (_, before, after) => {
		await expectFixed(before, after)
		await expectFixed(before.replaceAll('\n', '\r\n'), after.replaceAll('\n', '\r\n'))
	})
})

test('removes a useless check in a .vue file', async () => {
	const chip = (mark: string, label: string) =>
		`<template>\n\t<i>{{ text }} 👋</i>\n</template>\n\n<script setup lang="ts">\nconst f = (a${mark}: string) => ${label}\nconst text = f('a')\n</script>\n`
	const files = {
		'tsconfig.json': config(
			{ jsx: 'preserve' },
			{ contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }], include: ['src'] },
		),
		'src/Chip.vue': chip('?', `a ?? 'b'`),
	}

	expect((await fixAndExpectNothingLeft(files)).fixed).toEqual({ ...files, 'src/Chip.vue': chip('', 'a') })
})
