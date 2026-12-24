import type { SourceFile } from 'typescript/ast'

export type Template = { start: number; end: number; text: string; isInOtherFile: boolean }

const NO_TEMPLATE: Template = { start: 0, end: 0, text: '', isInOtherFile: false }

export const templateOf = ({ fileName, originalText }: SourceFile): Template => {
	const start = fileName.endsWith('.vue') ? originalText.indexOf('<template') : -1

	return start < 0
		? NO_TEMPLATE
		: {
				start,
				end: Math.max(start, originalText.lastIndexOf('</template')),
				text: originalText,
				isInOtherFile: /^[^>]*\ssrc=/.test(originalText.slice(start)),
			}
}

export const hasTemplate = ({ text }: Template) => text !== ''

export const tagAt = ({ end, start, text }: Template, position: number) => {
	const before = position > start && position < end ? text.slice(Math.max(0, position - 2), position) : ''

	if (before.endsWith('</')) {
		return 'closing'
	}

	return before.endsWith('<') ? 'opening' : 'none'
}

export const countsEveryMention = ({ end, start, text }: Template, name: string, known: ReadonlySet<number>) => {
	const pattern = new RegExp(String.raw`(?<![\w$/])${name.replaceAll('$', String.raw`\$`)}(?![\w$])`, 'g')

	return [...text.slice(start, end).matchAll(pattern)].every(({ index }) => known.has(start + index))
}
