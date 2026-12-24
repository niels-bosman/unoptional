import { test } from 'bun:test'
import { describeNative } from '../support/native.ts'
import { expectMarked, expectSilencedBy } from '../support/workspace.ts'

const inHook = (body: string) =>
	`import { useCallback, useEffect, useMemo } from 'react'\nexport const useShop = () => {\n${body}\n}`

describeNative('reports what every call of a callback supplies', () => {
	test.each<[string, string]>([
		['a parameter', `const load = useCallback((page?: number) => page, []) // ← page\nload(1)`],
		[
			'an option',
			`const load = useCallback((options?: { force?: boolean }) => options?.force, []) // ← options, force\nload({ force: true })`,
		],
		['a parameter with a default', `const load = useCallback((page = 1) => page, []) // ← page\nload(2)`],
		[
			'a callback that an effect depends on',
			`const load = useCallback((page?: number) => page, []) // ← page\nuseEffect(() => { load(1) }, [load])`,
		],
		[
			'a callback that another callback depends on',
			`const load = useCallback((page?: number) => page, []) // ← page\nreturn useCallback(() => load(1), [load])`,
		],
		[
			'a callback that a memo depends on',
			`const load = useCallback((page?: number) => page, []) // ← page\nreturn useMemo(() => load(1), [load])`,
		],
		['a function declared inside the hook', `const load = (page?: number) => page // ← page\nreturn load(1)`],
	])('%s', (_, body) => expectMarked({ 'src/shop.ts': inHook(body) }))
})

describeNative('stays silent about a callback', () => {
	const load = `const load = useCallback((page?: number) => page, [])`
	const files = { 'src/shop.ts': inHook(`${load} // ← page\nload(1)`) }

	test.each<[string, string]>([
		['that one call leaves out', `load(1)\nload()`],
		['that the hook returns', `load(1)\nreturn { load }`],
		['that is stored in a list', `load(1)\nreturn [load]`],
		['that is passed to a function', `load(1)\n;[1].forEach(load)`],
		['that is an argument of a hook, not a dependency', `load(1)\nuseEffect(load as () => void, [])`],
		['that a memo keeps in a list', `load(1)\nreturn useMemo(() => [load], [load])`],
	])('%s', (_, body) => expectSilencedBy(files, { 'src/shop.ts': inHook(`${load}\n${body}`) }))
})

describeNative('looks for a nested function by the function around it', () => {
	const files = {
		'src/list.ts': `export const useList = () => {\nconst open = (row?: number) => row // ← row\nreturn open(1)\n}\nuseList()`,
	}

	test('and ignores plain JavaScript that has the same name inside something else', () =>
		expectMarked({ ...files, 'scripts/run.js': `const open = () => 1\nopen()` }))

	test('and stays silent when plain JavaScript uses the function around it', () =>
		expectSilencedBy(files, { 'scripts/run.js': `import { useList } from '../src/list'\nuseList().open()` }))
})
