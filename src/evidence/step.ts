import { isQualifiedName, type Node, type SourceFile } from 'typescript/ast'
import { calleeName } from '../syntax.ts'

export type Place = { kind: 'checked' } | { kind: 'unchecked' } | { kind: 'argument'; receiver: string }
export type Step = Place | { kind: 'further out' } | { kind: 'other' }
export type Context = { file: SourceFile; ownTypeNames: ReadonlySet<string> }

export const CHECKED: Place = { kind: 'checked' }
export const UNCHECKED: Place = { kind: 'unchecked' }
export const FURTHER_OUT: Step = { kind: 'further out' }
export const OTHER: Step = { kind: 'other' }

export const argumentOf = (receiver: string): Place => ({ kind: 'argument', receiver })

export const lastNameOf = (node: Node) => (isQualifiedName(node) ? node.right.text : calleeName(node))
