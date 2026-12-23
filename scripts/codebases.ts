import type { Source } from '../test/support/clone.ts'

const pnpm = (version: string) => [`pnpm@${version}`, 'install', '--frozen-lockfile', '--ignore-scripts']
const yarn = ['corepack', 'yarn', 'install', '--immutable', '--mode=skip-build']

export const codebases: Record<string, Source> = {
	excalidraw: {
		repository: 'https://github.com/excalidraw/excalidraw.git',
		commit: 'c2afe49b0c37eef1983e65fc6a4a15d873a1fd0c',
		folder: '.',
		install: pnpm('11.28.12'),
	},
	'cal.com': {
		repository: 'https://github.com/calcom/cal.com.git',
		commit: 'ae027bb70e694e2d2c44569f398d6cbcee0389b1',
		folder: '.',
		install: yarn,
	},
	supabase: {
		repository: 'https://github.com/supabase/supabase.git',
		commit: '4248a88e81a62cf66d924617cc4a5e4aeeb4b0c2',
		folder: '.',
		install: pnpm('12.21.0'),
	},
	grafana: {
		repository: 'https://github.com/grafana/grafana.git',
		commit: 'afa73bbc3b76b12563c8b900b10badc85c727e63',
		folder: '.',
		install: pnpm('12.29.0'),
	},
	sentry: {
		repository: 'https://github.com/getsentry/sentry.git',
		commit: '0c0143fab47b28ebc7440d9c5ec2cbea19175d99',
		folder: '.',
		install: pnpm('12.10.1'),
	},
	vscode: {
		repository: 'https://github.com/microsoft/vscode.git',
		commit: '30c40ccc1274592402bc56e6db8b8bf2cbd8882a',
		folder: '.',
		install: pnpm('12.26.0'),
	},
	n8n: {
		repository: 'https://github.com/n8n-io/n8n.git',
		commit: 'c4521438055a1030f7f5791139a07ab0fe7c1161',
		folder: '.',
		install: pnpm('12.29.0'),
	},
	twenty: {
		repository: 'https://github.com/twentyhq/twenty.git',
		commit: 'e77299d020410adcc756faaf99911b596dfdc0ee',
		folder: '.',
		install: yarn,
	},
}
