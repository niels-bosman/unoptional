import { describe, test } from 'bun:test'
import { config, expectMarked, expectSilencedBy, type Files } from './support/workspace.ts'

const PICK = `function pick(id?: string) { return id }`

describe('reads one file for projects that see it differently', () => {
	const force = config({ moduleDetection: 'force' }, { include: ['../shared', '.'] })

	test('as a module first, and as a script at the end of a chain of imports', () => {
		const chain = Array.from({ length: 30 }, (_, at): [string, string] => [
			`one/step-${at}.ts`,
			`import './step-${at + 1}'`,
		])
		const files: Files = {
			...Object.fromEntries(chain),
			'one/tsconfig.json': config({ moduleDetection: 'legacy' }, { files: ['step-0.ts'] }),
			'one/step-30.ts': `/// <reference path="../shared/pick.ts" />\npick('a')\nexport {}`,
			'two/tsconfig.json': force,
			'two/main.ts': `function pick(id: string) { return id.length }\npick('b')`,
			'shared/pick.ts': `${PICK} // ← id`,
		}

		return expectSilencedBy(files, { 'one/step-9.ts': `import './step-10'\npick()` })
	})

	test('as a module for both', () => {
		const main = (call: string) => `import { pick } from '../shared/pick'\n${call}`
		const files: Files = {
			'one/tsconfig.json': config({ moduleDetection: 'legacy' }),
			'one/main.ts': main(`pick('a')`),
			'two/tsconfig.json': force,
			'two/main.ts': main(`pick('b')`),
			'shared/pick.ts': `export ${PICK} // ← id`,
		}

		return expectSilencedBy(files, { 'two/main.ts': main(`pick()`) })
	})

	test('when only markup makes it a module', () => {
		const chip = `const Chip = ({ id }: { id?: string }) => <i>{id}</i> // ← id\nconst app = <Chip id="a" />`
		const include = ['../shared', '.']

		return expectMarked({
			'one/tsconfig.json': config({ jsx: 'preserve', moduleDetection: 'auto' }, { include }),
			'one/more.tsx': `const other = <Chip id="b" />`,
			'two/tsconfig.json': config({ moduleDetection: 'auto' }, { include }),
			'two/more.tsx': chip,
			'shared/chip.tsx': chip,
		})
	})
})
