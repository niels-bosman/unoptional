import { isPropertyAccessExpression, type Node } from 'typescript/ast'
import { calleeName, isInSource, isMadeByMapper, originalStart } from '../syntax.ts'
import { type Index } from './index-of-names.ts'
import { type Name, type Survey } from './survey.ts'
import { hasTemplate, templateOf, type Template } from './templates.ts'
import { useOf, type Use } from './uses.ts'

export type Found = { name: Name; survey: Survey; template: Template; start: number; use: Use }

const ownerOf = (node: Node): string => (isPropertyAccessExpression(node) ? ownerOf(node.expression) : calleeName(node))

const canNameReceiver = (name: Name, { memberNames, namespaceNames }: Index) => {
	const { parent } = name

	if (!isPropertyAccessExpression(parent) || parent.name !== name || memberNames.has(name.text)) {
		return true
	}
	const owner = ownerOf(parent)

	return namespaceNames.has(owner) || isMadeByMapper(owner)
}

export const usesIn = (survey: Survey, index: Index): Found[] => {
	const template = templateOf(survey.file)

	return [...survey.names]
		.filter(([text]) => index.receiverNames.has(text))
		.flatMap(([, names]) => names)
		.filter(name => canNameReceiver(name, index))
		.map(name => ({ name, start: originalStart(name, survey.file) }))
		.filter(({ start }) => isInSource(start))
		.map(({ name, start }) => ({ name, survey, template, start, use: useOf(name, start, template) }))
		.filter(({ use }) => use.kind !== 'mention' || hasTemplate(template))
}
