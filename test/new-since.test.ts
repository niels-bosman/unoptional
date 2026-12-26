import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { cacheFilesIn, plant } from './support/cache.ts'
import { findingsIn, namesOf, runCli } from './support/cli.ts'
import { commit, git, withRepository } from './support/repository.ts'
import { config, linkDependencies, withFolder, type Files } from './support/workspace.ts'

const FULL_HISTORY =
	'This clone does not have the whole history. In GitHub Actions, set `fetch-depth: 0` for actions/checkout. Elsewhere, clone without `--depth`.\n'

const SECONDS_UNTIL_TIMES_ARE_TRUSTED = 2.1

const optional = (name: string) => `const ${name} = (size?: number) => size\n${name}(1)\nexport {}\n`
const files: Files = { '.gitignore': 'node_modules\ncopy', 'src/old.ts': optional('old') }

const add = (root: string, name: string) => {
	writeFileSync(join(root, `src/${name}.ts`), optional(name))
}
const addAndCommit = (root: string, name: string) => {
	add(root, name)
	commit(root)
}
const newIn = async (root: string, args: string[] = ['--new']) => {
	const found = namesOf(await findingsIn(root, args))

	expect(namesOf(await findingsIn(root, [...args, '--no-cache']))).toEqual(found)

	return found.map(name => name.replace(/^src\/(.*)\.ts:1 size$/, '$1'))
}

const withClone = (args: string[], use: (clone: string, origin: string) => Promise<void>) =>
	withRepository(files, async origin => {
		addAndCommit(origin, 'second')
		const clone = join(origin, 'copy')

		git(origin, 'clone', '--quiet', ...args, pathToFileURL(origin).href, clone)
		linkDependencies(clone)
		await use(clone, origin)
	})

describe('--new compares with', () => {
	test('the commit where the branch left the main branch', () =>
		withRepository(files, async root => {
			git(root, 'checkout', '--quiet', '-b', 'feature')
			addAndCommit(root, 'mine')
			git(root, 'checkout', '--quiet', 'main')
			addAndCommit(root, 'theirs')
			git(root, 'checkout', '--quiet', 'feature')
			expect(await newIn(root)).toEqual(['mine'])

			git(root, 'merge', '--quiet', '--no-commit', 'main')
			expect(await newIn(root), 'during a merge').toEqual(['mine'])
			commit(root)
			expect(await newIn(root), 'after a merge').toEqual(['mine'])
		}))

	test('the main branch of origin, and what is not pushed is new', () =>
		withClone([], async clone => {
			addAndCommit(clone, 'mine')
			expect(await newIn(clone)).toEqual(['mine'])
			expect((await runCli(clone, ['--new'])).output).toContain(
				'Compared with origin/main. 2 older findings are not shown.',
			)
			git(clone, 'remote', 'set-head', 'origin', '--delete')
			expect(await newIn(clone)).toEqual(['mine'])
		}))

	test('the branch that a pull request goes to in GitHub Actions', () =>
		withRepository(files, async root => {
			addAndCommit(root, 'second')
			git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD~1')
			git(root, 'update-ref', 'refs/remotes/origin/release', 'HEAD')
			expect(await newIn(root)).toEqual(['second'])
			expect((await runCli(root, ['--new'], { GITHUB_BASE_REF: 'release' })).output).toStartWith(
				'✔ Nothing changed since origin/release.\n',
			)
		}))

	test('any branch or commit that is named', () =>
		withRepository(files, async root => {
			addAndCommit(root, 'second')
			addAndCommit(root, 'third')
			add(root, 'fourth')
			expect(await newIn(root)).toEqual(['fourth'])
			expect(await newIn(root, ['--new=HEAD~1'])).toEqual(['fourth', 'third'])
			expect(await newIn(root, ['--new=main~2'])).toEqual(['fourth', 'second', 'third'])
		}))

	test('a commit without TypeScript, so everything is new', () =>
		withFolder({ ...files, '.gitignore': '*' }, async root => {
			git(root, 'init', '--quiet', '--initial-branch', 'main')
			git(root, 'commit', '--quiet', '--allow-empty', '--message', 'test')
			writeFileSync(join(root, '.gitignore'), 'node_modules')
			expect(await newIn(root)).toEqual(['old'])
		}))
})

test('--new says so when nothing changed', () =>
	withRepository(files, async root => {
		await runCli(root, ['--suppress'])
		commit(root)
		expect(await runCli(root, ['--new'])).toEqual({
			code: 0,
			errors: '',
			output: '✔ Nothing changed since main.\nChecked 0 files in 0.1s.\n',
		})
	}))

describe('--new looks again when the branches move and no file does, after a commit with', () => {
	test.each([
		['a new file', 'src/second.ts', optional('second'), 'second'],
		['an edit', 'src/old.ts', `${optional('old')}${optional('second')}`, 'src/old.ts:4 size'],
	])('%s', (_, file, content, found) =>
		withRepository(files, async root => {
			git(root, 'checkout', '--quiet', '-b', 'feature')
			writeFileSync(join(root, file), content)
			commit(root)
			add(root, 'third')
			await Bun.sleep(SECONDS_UNTIL_TIMES_ARE_TRUSTED * 1000)
			expect(await newIn(root)).toEqual([found, 'third'])
			git(root, 'branch', '--force', 'main', 'feature')
			expect(await newIn(root)).toEqual(['third'])
			git(root, 'branch', '--force', 'main', 'feature~1')
			expect(await newIn(root)).toEqual([found, 'third'])
		}),
	)
})

test('--new remembers what the old code had, also after an edit', () =>
	withRepository(files, async root => {
		await runCli(root, ['--new=HEAD'])
		add(root, 'second')
		expect(await newIn(root)).toEqual(['second'])
		plant(root, 'size', 'SIZE')
		add(root, 'third')
		expect(namesOf(await findingsIn(root, ['--new']))).toEqual([
			'src/old.ts:1 size',
			'src/second.ts:1 size',
			'src/third.ts:1 size',
		])
		expect(cacheFilesIn(root).length).toBeGreaterThan(0)
	}))

test('--new works in a hook, also in a worktree, and leaves nothing behind in Git', () =>
	withRepository({ ...files, 'app/tsconfig.json': config(), 'app/src/old.ts': optional('old') }, async root => {
		const worktree = join(root, 'copy')
		const hook = `#!/bin/sh\ncd app && node '${join(import.meta.dirname, '../src/cli.ts').replaceAll('\\', '/')}' --new > ../found.txt\nexit 0\n`

		git(root, 'worktree', 'add', '--quiet', '-b', 'feature', worktree)
		linkDependencies(worktree)
		mkdirSync(join(root, 'hooks'))
		writeFileSync(join(root, 'hooks/pre-commit'), hook, { mode: 0o755 })
		writeFileSync(join(worktree, 'app/src/old.ts'), `${optional('old')}${optional('mine')}`)
		git(worktree, '-c', `core.hooksPath=${join(root, 'hooks')}`, 'commit', '--quiet', '--all', '--message', 'test')

		const found = await Bun.file(join(worktree, 'found.txt')).text()

		expect(found).toStartWith('src/old.ts\n  4:15  error  `size` of `mine`')
		expect(found).toContain('Compared with main. 1 older finding is not shown.\n')
		rmSync(join(worktree, 'found.txt'))
		expect(git(worktree, 'status', '--porcelain')).toBe('')
	}))

describe('--new refuses to compare', () => {
	const refuses = async (root: string, message: string, args = ['--new']) => {
		expect(await runCli(root, args)).toEqual({ code: 2, errors: `Error: ${message}`, output: '' })
	}

	test('outside Git', () =>
		withFolder(files, root =>
			refuses(
				root,
				'--new needs a Git repository, because it compares your code with an earlier commit. fatal: not a git repository (or any of the parent directories): .git\n',
			),
		))

	test('without a commit', () =>
		withFolder(files, async root => {
			git(root, 'init', '--quiet')
			await refuses(root, '--new needs a commit to compare with, and there is none yet.\n')
		}))

	test('without a main branch', () =>
		withRepository(files, async root => {
			git(root, 'branch', '--move', 'trunk')
			await refuses(
				root,
				'--new cannot find the main branch. Name the branch or commit to compare with, as in --new=develop.\n',
			)
			expect((await runCli(root, ['--new=trunk'])).code).toBe(0)
		}))

	test('with a name that Git does not know', () =>
		withRepository(files, async root => {
			await refuses(root, '--new cannot find nope. Name a branch or commit that is in this repository.\n', [
				'--new=nope',
			])
			await refuses(root, 'nope does not exist. To compare with a branch or commit, write --new=<name>.\n', [
				'--new',
				'nope',
			])
		}))

	test('with a branch that has nothing in common', () =>
		withRepository(files, async root => {
			git(root, 'checkout', '--quiet', '--orphan', 'other')
			addAndCommit(root, 'mine')
			await refuses(root, '--new cannot find where your code and main split. The two have no commit in common.\n')
		}))

	test('in a clone without history, as in CI', () =>
		withClone(['--depth', '1'], async (clone, origin) => {
			git(clone, 'checkout', '--quiet', '--detach')
			git(clone, 'branch', '--delete', '--force', 'main')
			git(clone, 'remote', 'remove', 'origin')
			await refuses(clone, `--new cannot find the main branch. ${FULL_HISTORY}`)
			await refuses(clone, `--new cannot find HEAD~1. ${FULL_HISTORY}`, ['--new=HEAD~1'])

			git(origin, 'checkout', '--quiet', '-b', 'feature', 'HEAD~1')
			addAndCommit(origin, 'mine')
			git(clone, 'fetch', '--quiet', '--depth', '1', pathToFileURL(origin).href, 'feature:refs/remotes/origin/main')
			await refuses(clone, `--new cannot find where your code and origin/main split. ${FULL_HISTORY}`)
		}))

	test('with old code that cannot be checked', () => {
		const mapper = { contentMappers: [{ package: 'no-such-mapper', extensions: ['.vue'] }] }

		return withRepository({ ...files, 'tsconfig.json': config({}, mapper), 'src/App.vue': '<p />' }, async root => {
			writeFileSync(join(root, 'tsconfig.json'), config())
			const { code, errors, output } = await runCli(root, ['--new'])

			expect(errors).toStartWith('Error: --new cannot check your code as it was at main. tsconfig.json: ')
			expect(errors).toContain("'no-such-mapper' could not be resolved")
			expect({ code, output }).toEqual({ code: 2, output: '' })
		})
	})
})

test('a plain run tells about --new when there is a lot to do', () =>
	withFolder({ 'src/main.ts': Array.from({ length: 20 }, (_, at) => optional(`pad${at}`)).join('') }, async root => {
		expect((await runCli(root)).output).toContain('\n  To see only what your branch adds, run with --new.\n')
		expect(existsSync(join(root, '.git'))).toBe(false)
	}))
