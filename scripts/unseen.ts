import type { Source } from '../test/support/clone.ts'

const pnpm = (version: string, ...rest: string[]) => [
	'--force',
	`pnpm@${version}`,
	'install',
	'--frozen-lockfile',
	'--ignore-scripts',
	...rest,
]
const npm = ['npm@11.19.1', 'ci', '--ignore-scripts']

export type Unseen = Source & { configsWithVue: string[] }

const from = (name: string, commit: string, install: string[], ...configsWithVue: string[]): Unseen => ({
	repository: `https://github.com/${name}.git`,
	commit,
	folder: '.',
	install,
	configsWithVue,
})

export const unseen: Record<string, Unseen> = {
	directus: from('directus/directus', '7ef25318fc81c6d713b03e8ba2cc78ee1989facf', pnpm('12.4.1'), 'app/tsconfig.json'),
	documenso: from('documenso/documenso', '1af80278910157ec04783552cfeafd2ce017fbad', npm),
	hoppscotch: from(
		'hoppscotch/hoppscotch',
		'f690151d3f262c97305f87ddf141c6c39699b21e',
		pnpm('10.34.9'),
		'packages/hoppscotch-agent/tsconfig.json',
		'packages/hoppscotch-common/tsconfig.json',
		'packages/hoppscotch-desktop/tsconfig.json',
		'packages/hoppscotch-selfhost-web/tsconfig.json',
		'packages/hoppscotch-sh-admin/tsconfig.json',
	),
	'jellyfin-web': from('jellyfin/jellyfin-web', '3f312646a9728348749fe448cfd371e8e0a1352c', npm),
	logto: from('logto-io/logto', '8768ff2b08f23bf2fdb340176f21d292536120b6', pnpm('12.29.0')),
	misskey: from(
		'misskey-dev/misskey',
		'47f2f6348930485ee41977a70073bb6b0ba1560a',
		pnpm('12.30.0', '--config.engine-strict=false'),
		'packages/frontend/tsconfig.json',
		'packages/frontend-embed/tsconfig.json',
		'packages/frontend-shared/tsconfig.json',
	),
	'social-app': from('bluesky-social/social-app', '946700f30a6fcb239e477a9f5eaf3aeffff344b5', pnpm('12.29.0')),
	tldraw: from('tldraw/tldraw', '4ef85f2787670b6eaaf5e4f94786dac1bac9bd93', pnpm('12.16.1')),
	'trigger.dev': from('triggerdotdev/trigger.dev', '33ff850594f22d5bb0303c45cc9a5be500c6e039', pnpm('10.33.2')),
	typeorm: from('typeorm/typeorm', 'a68efbacdfceca3f2b76ffcbdf7de7c1ab8b09a5', pnpm('12.22.0')),
	umami: from('umami-software/umami', '71b7be542490e6b7b342e4cf6873af592fbc1833', pnpm('12.3.4')),
	vue: from('vuejs/core', '2f58b13776679d67f1de87f45e148d72ea73ef9e', pnpm('12.29.0')),
}
