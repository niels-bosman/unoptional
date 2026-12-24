import { describe, test } from 'bun:test'
import { expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

describe('stays silent when a module is reached as a whole', () => {
	const files: Files = {
		'src/page.ts': `export type Box = { height?: number } // ← height\nexport const open = (box: Box, wide?: boolean) => [box, wide] // ← wide`,
		'src/main.ts': `import { open } from './page'\nopen({ height: 1 }, true)`,
		'src/env.d.ts': `interface ImportMeta { glob(pattern: string): Record<string, unknown> }`,
	}

	test.each<[string, Files]>([
		['through a dynamic import', { 'src/more.ts': `export const load = () => import('./page')` }],
		[
			'through a dynamic import with a variable',
			{
				'src/more.ts':
					'export const load = (name: string) => import(`./${name}`)\nexport const names = ["open"]\nexport type Box = {}',
			},
		],
		...['./page', './${name}.js', '../${name}.ts', '@/${name}', '#src/${name}', '../${name}/${name}/${name}age'].map(
			(path): [string, Files] => [
				`through a dynamic import of the template ${path}`,
				{ 'src/more.ts': `export const load = (name: string) => [name, import(\`${path}\`)]` },
			],
		),
		...[
			'./pag*.ts',
			'./@(page|other).ts',
			'../@(src|lib)/page.ts',
			'./!(main).ts',
			'./+([a-p]).ts',
			'./p{a..c}ge.ts',
			'./[[:alpha:]]age.ts',
			'./PA*.ts',
		].map((glob): [string, Files] => [
			`through import.meta.glob of ${glob}`,
			{ 'src/more.ts': `export const pages = import.meta.glob('${glob}')` },
		]),
		[
			'through a namespace that is passed on',
			{ 'src/more.ts': `import * as page from './page'\nexport const pages = { page }` },
		],
		[
			'through a namespace behind a re-export',
			{
				'src/all.ts': `export * from './page'`,
				'src/more.ts': `import * as all from './all'\nexport const pages = Object.values(all)`,
			},
		],
	])('%s', (_, twist) => expectSilencedBy(files, twist))

	test('through import.meta.glob, in a hidden folder', () =>
		expectSilencedBy(
			{
				...files,
				'src/.box/pad.ts': `export const pad = (size?: number) => [size] // ← size`,
				'src/pad.ts': `import { pad } from './.box/pad'\npad(1)`,
			},
			{
				'src/page.ts': 'export const open = (...boxes: unknown[]) => boxes',
				'src/more.ts': `export const all = import.meta.glob('./**/pad.ts')`,
			},
		))

	test.each<[string, Files]>([
		[
			'when a namespace only reads members',
			{ 'src/more.ts': `import * as page from './page'\npage.open({ height: 1 }, true)` },
		],
		[
			'when a dynamic import has only a variable',
			{ 'src/more.ts': 'export const load = (url: string) => import(`${url}`)' },
		],
		['when a glob starts in another folder', { 'lib/more.ts': `export const all = import.meta.glob('./*.ts')` }],
		[
			'when a glob leaves it out',
			{ 'src/more.ts': `export const all = import.meta.glob(['./env*.ts', '!./page.ts'] as never)` },
		],
	])('but still reports it %s', (_, others) => expectMarked({ ...files, ...others }))
})
