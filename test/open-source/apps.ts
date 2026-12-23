export type App = {
	repository: string
	/** Pinned, so that the findings below stay the same. */
	commit: string
	/** Where to install and run, inside the repository. */
	folder: string
	install: string[]
	/** Written into the app first, for settings that the app itself lacks. */
	files?: Record<string, string>
	args: string[]
	/** Every finding, each checked by hand against all uses in the app. */
	findings: string[]
	/** One more use that leaves a value out, and the findings that it must silence. */
	twist: { file: string; code: string; silences: string[] }
}

export const apps: Record<string, App> = {
	'bulletproof-react': {
		repository: 'https://github.com/alan2207/bulletproof-react.git',
		commit: '9506629ed003a561c6627735480cce4994244bb4',
		folder: 'apps/react-vite',
		install: ['yarn@1.22.22', 'install', '--frozen-lockfile', '--ignore-scripts', '--ignore-engines', '--silent'],
		args: ['tsconfig.json'],
		findings: [
			'src/components/ui/dialog/confirmation-dialog/confirmation-dialog.tsx:21 body',
			'src/components/ui/dialog/confirmation-dialog/confirmation-dialog.tsx:23 icon',
			'src/features/comments/api/create-comment.ts:27 mutationConfig',
			'src/features/comments/api/delete-comment.ts:14 mutationConfig',
			'src/features/comments/api/get-comments.ts:12 page',
			'src/features/discussions/api/create-discussion.ts:29 options',
			'src/features/discussions/api/delete-discussion.ts:20 options',
			'src/features/discussions/api/get-discussions.ts:30 page',
			'src/features/discussions/api/update-discussion.ts:31 options',
			'src/features/discussions/components/discussions-list.tsx:16 onDiscussionPrefetch',
			'src/features/teams/api/get-teams.ts:22 options',
			'src/features/users/api/delete-user.ts:20 options',
			'src/features/users/api/update-profile.ts:25 options',
		],
		twist: {
			file: 'src/twist.tsx',
			code: `import { ConfirmationDialog } from '@/components/ui/dialog';
import { useTeams } from '@/features/teams/api/get-teams';

export const Twist = () => {
  useTeams();

  return <ConfirmationDialog title="Sure?" icon="info" triggerButton={<i />} confirmButton={<i />} />;
};
`,
			silences: [
				'src/components/ui/dialog/confirmation-dialog/confirmation-dialog.tsx:21 body',
				'src/features/teams/api/get-teams.ts:22 options',
			],
		},
	},
	'vue3-realworld-example-app': {
		repository: 'https://github.com/mutoe/vue3-realworld-example-app.git',
		commit: '741c215ef0f674f90fcb03c5493a1b3a3a7f1b03',
		folder: '.',
		install: ['pnpm@10', 'install', '--frozen-lockfile', '--ignore-scripts', '--silent'],
		files: {
			'tsconfig.unoptional.json': JSON.stringify({
				extends: './tsconfig.json',
				contentMappers: [{ package: '@vue/content-mapper', extensions: ['.vue'] }],
				references: [{ path: './tsconfig.node.json' }, { path: './playwright/tsconfig.json' }],
			}),
		},
		args: ['tsconfig.unoptional.json', '--runExternalCode'],
		findings: [
			'playwright/page-objects/article-detail.page-object.ts:14 position',
			'src/plugins/marked.ts:5 markdown',
			'src/services/index.ts:18 page',
		],
		twist: {
			file: 'src/twist.ts',
			code: `import { pageToOffset } from 'src/services'\n\nexport const first = pageToOffset()\n`,
			silences: ['src/services/index.ts:18 page'],
		},
	},
}
