import type { CompilerName } from '../compiler/index.ts'
import type { Candidate, Index } from '../evidence/index.ts'
import type { Equipment } from './member.ts'
import type { Share } from './share.ts'

export type Settings = { compiler: CompilerName; runExternalCode: boolean }

export type WorkerSettings = Settings & Equipment & { root: string }

export type Request =
	| { method: 'survey'; share: Share }
	| { method: 'learn'; index: Index }
	| { method: 'read'; share: Share }
	| { method: 'report' }
	| { method: 'findBreaking'; share: Share; candidates: Candidate[] }
	| { method: 'close' }

export type Reply<Answer> =
	{ kind: 'answer'; answer: Answer } | { kind: 'usage error'; message: string } | { kind: 'crash'; error: unknown }
