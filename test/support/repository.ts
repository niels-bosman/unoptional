import { expect } from 'bun:test'
import { withFolder, type Files } from './workspace.ts'

const SETTINGS = ['user.name=test', 'user.email=test@example.com', 'commit.gpgSign=false', 'protocol.file.allow=always']

export const git = (root: string, ...args: string[]) => {
	const { stderr, stdout, success } = Bun.spawnSync(['git', ...SETTINGS.flatMap(setting => ['-c', setting]), ...args], {
		cwd: root,
	})

	expect(success, stderr.toString()).toBe(true)

	return stdout.toString().trim()
}

export const commit = (root: string) => {
	git(root, 'add', '--all')
	git(root, 'commit', '--quiet', '--no-verify', '--message', 'test')
}

export const withRepository = <Result>(files: Files, use: (root: string) => Promise<Result>) =>
	withFolder({ '.gitignore': 'node_modules', ...files }, async root => {
		git(root, 'init', '--quiet', '--initial-branch', 'main')
		commit(root)

		return await use(root)
	})
