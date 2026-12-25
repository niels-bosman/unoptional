import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SEAL = 8

const folderOf = (root: string) => join(root, 'node_modules/.cache/unoptional')

export const cacheFilesIn = (root: string) => readdirSync(folderOf(root)).map(name => join(folderOf(root), name))

const seal = (content: Buffer) => {
	const end = Buffer.alloc(SEAL)

	end.writeBigUInt64LE(Bun.hash.xxHash3(content))

	return Buffer.concat([content, end])
}

const swap = (content: Buffer, before: string, after: string) => {
	const swapped = Buffer.from(content)

	for (let at = swapped.indexOf(before); at !== -1; at = swapped.indexOf(before, at + 1)) {
		swapped.write(after, at)
	}

	return swapped
}

export const plant = (root: string, before: string, after: string) => {
	const changed = cacheFilesIn(root).filter(file => {
		const content = readFileSync(file).subarray(0, -SEAL)

		writeFileSync(file, seal(swap(content, before, after)))

		return content.includes(before)
	})

	if (changed.length === 0 || before.length !== after.length) {
		throw new Error(`The cache holds no "${before}" that "${after}" can take the place of.`)
	}
}
