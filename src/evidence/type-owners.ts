import { isInterfaceDeclaration, isTypeAliasDeclaration, isTypeLiteralNode, type Node } from 'typescript/ast'
import { ancestorsOf, isMadeByMapper, keyOf } from '../syntax.ts'

export const isTypeDeclaration = (node: Node) => isInterfaceDeclaration(node) || isTypeAliasDeclaration(node)

const isTypeOwner = (node: Node) => isTypeDeclaration(node) || isTypeLiteralNode(node)

export const typeOwnersOf = (node: Node) => [node, ...ancestorsOf(node)].filter(isTypeOwner).map(keyOf)

export const isInNamedType = (node: Node) =>
	ancestorsOf(node).some(
		parent => isTypeOwner(parent) && !(isTypeAliasDeclaration(parent) && isMadeByMapper(parent.name.text)),
	)
