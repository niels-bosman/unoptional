import type { Equipment } from '../compiler/index.ts'
import type { CompilerName } from '../compilers.ts'
import type { Candidate, Focus } from '../evidence/index.ts'
import type { Share } from './share.ts'

export type Settings = { compiler: CompilerName; runExternalCode: boolean }

export type WorkerSettings = Settings & Equipment & { root: string; files: string }

export type Request =
	| { method: 'survey'; share: Share }
	| { method: 'record'; shares: Share[]; focus: Focus }
	| { method: 'findBreaking'; share: Share; candidates: Candidate[] }
	| { method: 'close' }

export type Reply<Answer> =
	{ kind: 'answer'; answer: Answer } | { kind: 'usage error'; message: string } | { kind: 'crash'; error: unknown }
