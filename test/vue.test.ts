import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const mappers: Array<[string, string]> = [
	['@chatium/vue-ts-mapper-rs', '@chatium/vue-ts-mapper-rs'],
	['@vue/content-mapper', '@vue/content-mapper'],
]
const flags = ['--runExternalCode']

describe.each(mappers)('with %s', (_, mapper) => {
	const base: Files = {
		'tsconfig.json': config(
			{ jsx: 'preserve' },
			{ contentMappers: [{ package: mapper, extensions: ['.vue'] }], include: ['src'] },
		),
	}
	const chip = (script: string, template = '<i>{{ label }}</i>') =>
		`<script setup lang="ts">\n${script}\n</script>\n\n<template>\n\t${template}\n</template>\n`
	const app = (template: string, script = `import Chip from './Chip.vue'`) => chip(script, template)

	describe('reports a prop that every parent passes', () => {
		test.each<[string, Files]>([
			[
				'an attribute',
				{
					'src/Chip.vue': chip(`defineProps<{ label?: string }>() // ← label`),
					'src/App.vue': app(`<Chip label="a" />`),
				},
			],
			[
				'a bound attribute',
				{
					'src/Chip.vue': chip(`defineProps<{ label?: string }>() // ← label`),
					'src/App.vue': app(`<Chip :label="'a'" />`),
				},
			],
			[
				'a kebab-case attribute',
				{
					'src/Chip.vue': chip(`defineProps<{ iconName?: string }>() // ← iconName`, `<i>{{ iconName }}</i>`),
					'src/App.vue': app(`<Chip icon-name="a" />`),
				},
			],
			[
				'a named props type',
				{
					'src/Chip.vue': chip(`type Props = {\n\tlabel?: string // ← label\n}\ndefineProps<Props>()`),
					'src/App.vue': app(`<Chip label="a" />`),
				},
			],
			[
				'props in another file',
				{
					'src/props.ts': `export type Props = { label?: string } // ← label`,
					'src/Chip.vue': chip(`import type { Props } from './props'\ndefineProps<Props>()`),
					'src/App.vue': app(`<Chip label="a" />`),
				},
			],
			[
				'a withDefaults default',
				{
					'src/Chip.vue': chip(`withDefaults(defineProps<{ label?: string }>(), { label: 'x' }) // ← label`),
					'src/App.vue': app(`<Chip label="a" />`),
				},
			],
			[
				'a destructured default',
				{
					'src/Chip.vue': chip(`const { label = 'x' } = defineProps<{ label?: string }>() // ← label`),
					'src/App.vue': app(`<Chip label="a" />`),
				},
			],
			[
				'an async component',
				{
					'src/Chip.vue': chip(`defineProps<{ label?: string }>() // ← label`),
					'src/App.vue': app(
						`<Chip label="a" />`,
						`import { defineAsyncComponent } from 'vue'\nconst Chip = defineAsyncComponent(() => import('./Chip.vue'))`,
					),
				},
			],
			[
				'v-bind with the prop',
				{
					'src/Chip.vue': chip(`defineProps<{ label?: string }>() // ← label`),
					'src/App.vue': app(
						`<Chip v-bind="shared" />`,
						`import Chip from './Chip.vue'\nconst shared = { label: 'a' }`,
					),
				},
			],
			[
				'a function in the script',
				{
					'src/App.vue': app(
						`<i>{{ text }}</i>`,
						`const pad = (text: string, size = 2) => text.padEnd(size) // ← size\nconst text = pad('a', 1)`,
					),
				},
			],
			[
				'a function in a template',
				{
					'src/App.vue': app(
						`<i>{{ pad('a', 1) }}</i>`,
						`const pad = (text: string, size = 2) => text.padEnd(size) // ← size`,
					),
				},
			],
		])('%s', (_name, files) => expectMarked({ ...base, ...files }, flags))
	})

	describe('stays silent about a prop', () => {
		const files: Files = {
			...base,
			'src/Chip.vue': chip(`defineProps<{ label?: string }>() // ← label`),
			'src/App.vue': app(`<Chip label="a" />`),
		}

		test.each<[string, Files]>([
			['that one parent leaves out', { 'src/Other.vue': app(`<Chip />`) }],
			[
				'that one parent may leave undefined',
				{
					'src/Other.vue': app(
						`<Chip :label="label" />`,
						`import Chip from './Chip.vue'\ndefineProps<{ label: string | undefined }>()`,
					),
				},
			],
			['that v-bind leaves out', { 'src/Other.vue': app(`<Chip v-bind="{}" />`) }],
			['that a tag with a type error leaves out', { 'src/Other.vue': app(`<Chip :unknown="1" />`) }],
			['that v-bind of attributes may leave out', { 'src/Other.vue': app(`<Chip v-bind="$attrs" />`) }],
			[
				'that v-bind of any may leave out',
				{ 'src/Other.vue': app(`<Chip v-bind="loose" />`, `import Chip from './Chip.vue'\ndeclare const loose: any`) },
			],
			['of a component used through :is', { 'src/Other.vue': app(`<component :is="Chip" />`) }],
			[
				'of a component chosen in the script',
				{ 'src/Other.vue': app(`<component :is="shown" />`, `import Chip from './Chip.vue'\nconst shown = Chip`) },
			],
			[
				'of a page in a router',
				{ 'src/router.ts': `import Chip from './Chip.vue'\nexport const routes = [{ path: '/', component: Chip }]` },
			],
			[
				'of a lazy page in a router',
				{ 'src/router.ts': `export const routes = [{ path: '/', component: () => import('./Chip.vue') }]` },
			],
			[
				'of a component that is mounted by hand',
				{
					'src/mount.ts': `import { createApp } from 'vue'\nimport Chip from './Chip.vue'\ncreateApp(Chip).mount('#app')`,
				},
			],
			[
				'of a globally registered component',
				{
					'src/plugin.ts': `import type { App } from 'vue'\nimport Chip from './Chip.vue'\nexport const install = (app: App) => app.component('Chip', Chip)`,
				},
			],
			[
				'that a component test leaves out',
				{ 'src/Chip.test.ts': `import { h } from 'vue'\nimport Chip from './Chip.vue'\nh(Chip, {})` },
			],
		])('%s', (_name, twist) => expectSilencedBy(files, twist, flags))

		test('of a page that nothing renders', () =>
			expectMarked({ ...base, 'src/Page.vue': chip(`defineProps<{ label?: string }>()`) }, flags))
	})

	test('stays silent about a function that a template also calls without the argument', () =>
		expectSilencedBy(
			{
				...base,
				'src/App.vue': app(
					`<i>{{ pad('a', 1) }}</i>`,
					`const pad = (text: string, size = 2) => text.padEnd(size) // ← size`,
				),
			},
			{
				'src/App.vue': app(
					`<i>{{ pad('a', 1) }}</i><b :title="pad('b')" />`,
					`const pad = (text: string, size = 2) => text.padEnd(size)`,
				),
			},
			flags,
		))

	describe('stays silent when a template in another file may leave it out', () => {
		const page = (template: string, script: string) => `${template}\n<script setup lang="ts">\n${script}\n</script>\n`
		const calls = `const pad = (text: string, size = 2) => text.padEnd(size) // ← size\npad('a', 1)`

		test.each<[string, Files, Files]>([
			[
				'of a function',
				{ 'src/App.vue': page('<template><i /></template>', calls) },
				{ 'src/App.vue': page('<template src="./app.html"></template>', calls) },
			],
			[
				'of a function, without a closing tag',
				{ 'src/App.vue': page('<template><i /></template>', calls) },
				{ 'src/App.vue': page(`<template lang="html" src='./app.html' />`, calls) },
			],
			[
				'of a component',
				{
					'src/Chip.vue': chip(`defineProps<{ label?: string }>() // ← label`),
					'src/App.vue': app(`<Chip label="a" />`),
				},
				{
					'src/Page.vue': page('<template src="./page.html"></template>', `import Chip from './Chip.vue'`),
				},
			],
		])('%s', (_, files, twist) => expectSilencedBy({ ...base, ...files }, twist, flags))
	})

	test('stays silent about a function that a template passes to an event', () =>
		expectSilencedBy(
			{
				...base,
				'src/App.vue': app(
					`<i @click="log('a')" />`,
					`const log = (event?: unknown) => { console.log(event) } // ← event`,
				),
			},
			{
				'src/App.vue': app(
					`<i @click="log('a')" /><b @click="log" />`,
					`const log = (event?: unknown) => { console.log(event) }`,
				),
			},
			flags,
		))
})
